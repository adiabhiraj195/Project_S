import { randomUUID } from "node:crypto";
import {
  canonicalOutputFormatSchema,
  type ContinuityReport,
  type ConvertEpisodeFormatRequest,
  type OutputFormat,
  type RegenerateEpisodeVersionRequest,
  type ReviewEpisodeVersionRequest,
  type StoryPreservationReport,
  type StructuredEpisode,
} from "@story-engine/contracts";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  resolveIdempotencyKey,
} from "@story-engine/shared";
import type {
  EpisodeEntity,
  EpisodeVersionEntity,
  GenerationRunEntity,
  RepositoryRegistry,
  UnitOfWork,
} from "../repositories.js";
import {
  computeSourceVersionHash,
  isEpisodeEligibleForConversion,
  isVersionApproved,
  resolveVersionOutputFormat,
} from "../rules/story-preservation.js";
import { requireOwnedUniverse } from "./authorization.js";

const ACTIVE_CONVERSION_STATUSES = new Set([
  "queued",
  "generating",
  "validating",
  "evaluating",
]);

function isUniqueConstraintConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: unknown }).code;
  return code === "P2002";
}

function buildQueuedConversionPlaceholder(params: {
  episode: EpisodeEntity;
  targetFormat: OutputFormat;
}): StructuredEpisode {
  return {
    schemaVersion: 1,
    episodeTitle: params.episode.title,
    synopsis: params.episode.synopsis,
    format: params.targetFormat,
    outputFormat: params.targetFormat,
    scenes: [
      {
        id: "sc_pending",
        sequence: 1,
        heading: "Conversion Pending",
        locationId: null,
        environment: "",
        time: "Pending",
        mood: "Pending",
        visualDescription: "Format conversion queued.",
        continuityNotes: [],
        charactersPresent: [],
        beats: [
          {
            id: "beat_pending",
            type: "narration",
            text: "Conversion is queued and will populate once completed.",
          },
        ],
        soundDesign: [],
        transition: "cut",
      },
    ],
  };
}

export class EpisodeConversionService {
  constructor(
    private readonly repos: RepositoryRegistry,
    private readonly uow: UnitOfWork,
  ) {}

  async requestFormatConversion(params: {
    userId: string;
    episodeId: string;
    input: ConvertEpisodeFormatRequest;
    explicitIdempotencyKey?: string;
  }): Promise<{
    run: GenerationRunEntity;
    version: EpisodeVersionEntity;
    created: boolean;
  }> {
    const episode = await this.repos.episodes.findById(params.episodeId);
    if (!episode) {
      throw new NotFoundError("Episode not found.");
    }
    const universe = await requireOwnedUniverse(this.repos, episode.universeId, params.userId);
    if (universe.status !== "approved") {
      throw new ConflictError("Universe must be approved before converting an episode.");
    }

    if (!isEpisodeEligibleForConversion(episode)) {
      throw new ConflictError(
        `Only approved or published episodes can be converted to another format (current status: '${episode.status}').`,
      );
    }

    const sourceVersion = await this.repos.episodes.findVersionById(params.input.sourceVersionId);
    if (!sourceVersion || sourceVersion.episodeId !== episode.id) {
      throw new NotFoundError("Source episode version not found for this episode.");
    }
    if ((sourceVersion.generationStatus ?? "completed") !== "completed") {
      throw new ConflictError(
        `Source version v${sourceVersion.version} is not ready for conversion (generation status: '${sourceVersion.generationStatus}').`,
      );
    }
    if (!isVersionApproved(episode, sourceVersion)) {
      throw new ConflictError(
        `Source version v${sourceVersion.version} must be approved before converting to another format.`,
      );
    }

    const sourceFormat = resolveVersionOutputFormat(episode, sourceVersion);
    const parsedTarget = canonicalOutputFormatSchema.safeParse(params.input.targetFormat);
    if (!parsedTarget.success) {
      throw new ValidationError(
        `Unsupported target format: '${params.input.targetFormat}'.`,
      );
    }
    const targetFormat = parsedTarget.data;

    if (targetFormat === sourceFormat) {
      throw new ValidationError(
        `Target format '${targetFormat}' cannot be the same as source format '${sourceFormat}'.`,
      );
    }

    const explicitKey = params.explicitIdempotencyKey ?? params.input.idempotencyKey;
    const idempotencyKey = explicitKey
      ? resolveIdempotencyKey({
          explicitKey,
          userId: params.userId,
          operation: "episode.convert_format",
          targetId: `${episode.id}:${sourceVersion.id}:${targetFormat}`,
          payload: params.input,
        })
      : resolveIdempotencyKey({
          userId: params.userId,
          operation: "episode.convert_format",
          targetId: `${episode.id}:${sourceVersion.id}:${targetFormat}`,
          payload: {
            sourceVersionId: sourceVersion.id,
            targetFormat,
            narrativeConfig: params.input.narrativeConfig ?? null,
            instructions: params.input.instructions ?? null,
            nonce: randomUUID(),
          },
        });

    if (explicitKey) {
      const existingRun = await this.repos.generationRuns.findByIdempotencyKey(idempotencyKey);
      if (existingRun) {
        const targetVerId =
          typeof existingRun.input["targetVersionId"] === "string"
            ? existingRun.input["targetVersionId"]
            : null;
        const existingVersion = targetVerId
          ? await this.repos.episodes.findVersionById(targetVerId)
          : null;
        if (existingVersion) {
          return { run: existingRun, version: existingVersion, created: false };
        }
      }
    }

    // Check for duplicate active conversion for same episode & targetFormat
    const existingVersions = await this.repos.episodes.listVersions(episode.id);
    const activeVersion = existingVersions.find(
      (v) =>
        resolveVersionOutputFormat(episode, v) === targetFormat &&
        v.generationStatus !== undefined &&
        ACTIVE_CONVERSION_STATUSES.has(v.generationStatus),
    );
    if (activeVersion) {
      throw new ConflictError(
        `A conversion to format '${targetFormat}' is already in progress for this episode.`,
      );
    }
    const activeRun = this.repos.generationRuns.findActiveConversionForEpisode
      ? await this.repos.generationRuns.findActiveConversionForEpisode(episode.id, targetFormat)
      : null;
    if (activeRun) {
      throw new ConflictError(
        `A conversion to format '${targetFormat}' is already in progress for this episode.`,
      );
    }

    const sourceContentHash = computeSourceVersionHash(sourceVersion);
    const targetVersionId = randomUUID();

    try {
      return await this.uow.runInTransaction(async (tx) => {
        const txVersions = await tx.episodes.listVersions(episode.id);
        const txActive = txVersions.find(
          (v) =>
            resolveVersionOutputFormat(episode, v) === targetFormat &&
            v.generationStatus !== undefined &&
            ACTIVE_CONVERSION_STATUSES.has(v.generationStatus),
        );
        if (txActive) {
          throw new ConflictError(
            `A conversion to format '${targetFormat}' is already in progress for this episode.`,
          );
        }

        const nextVersionNumber = tx.episodes.allocateNextVersionNumber
          ? await tx.episodes.allocateNextVersionNumber(episode.id)
          : txVersions.reduce((max, v) => Math.max(max, v.version), 0) + 1;

        const runInput: Record<string, unknown> = {
          jobType: "episode_format_conversion",
          episodeId: episode.id,
          universeId: episode.universeId,
          ...(episode.storyArcId ? { storyArcId: episode.storyArcId } : {}),
          ...(episode.roadmapItemId ? { roadmapItemId: episode.roadmapItemId } : {}),
          sourceVersionId: sourceVersion.id,
          sourceVersionNumber: sourceVersion.version,
          targetVersionId,
          sourceFormat,
          targetFormat,
          outputFormat: targetFormat,
          sourceContentHash,
          ...(params.input.narrativeConfig ? { narrativeConfig: params.input.narrativeConfig } : {}),
          ...(params.input.instructions ? { instructions: params.input.instructions } : {}),
        };

        const run = await tx.generationRuns.create({
          userId: params.userId,
          universeId: episode.universeId,
          storyArcId: episode.storyArcId,
          episodeId: episode.id,
          workflowType: "episode_format_conversion",
          status: "queued",
          idempotencyKey,
          currentNode: "queued",
          input: runInput,
          result: null,
          error: null,
          threadId: `run-${randomUUID()}`,
          checkpointRef: null,
          promptVersion: "episode-conversion.v1",
          modelMetadata: {
            sourceVersionId: sourceVersion.id,
            sourceFormat,
            targetFormat,
          },
          usage: null,
          startedAt: null,
          completedAt: null,
        });

        const version = await tx.episodes.createVersion({
          id: targetVersionId,
          episodeId: episode.id,
          version: nextVersionNumber,
          outputFormat: targetFormat,
          sourceVersionId: sourceVersion.id,
          sourceFormat,
          structuredContent: buildQueuedConversionPlaceholder({ episode, targetFormat }),
          renderedContent: "",
          wordCount: 0,
          narrationWordCount: 0,
          generationRunId: run.id,
          generationStatus: "queued",
          reviewStatus: "pending_review",
          qualityEvaluation: null,
          continuityReport: null,
          storyPreservationReport: null,
          isPublished: false,
          createdBy: params.userId,
          approvedBy: null,
          approvedAt: null,
          reviewComment: null,
          changeSummary: `Converting from v${sourceVersion.version} (${sourceFormat}) to ${targetFormat}`,
          generationMetadata: {
            sourceVersionId: sourceVersion.id,
            sourceVersionNumber: sourceVersion.version,
            sourceFormat,
            targetFormat,
            sourceContentHash,
            ...(params.input.narrativeConfig
              ? { narrativeConfig: params.input.narrativeConfig }
              : {}),
            ...(params.input.instructions ? { instructions: params.input.instructions } : {}),
          },
        });

        await tx.auditLogs.create({
          userId: params.userId,
          universeId: episode.universeId,
          action: "EPISODE_FORMAT_CONVERSION_QUEUED",
          entityType: "episode_version",
          entityId: version.id,
          before: null,
          after: {
            episodeId: episode.id,
            sourceVersionId: sourceVersion.id,
            sourceFormat,
            targetFormat,
            generationRunId: run.id,
          },
          metadata: {},
        });

        return { run, version, created: true };
      });
    } catch (error) {
      if (isUniqueConstraintConflict(error)) {
        throw new ConflictError(
          `A conversion to format '${targetFormat}' is already in progress for this episode.`,
        );
      }
      throw error;
    }
  }

  async reviewConvertedVersion(params: {
    userId: string;
    episodeId: string;
    versionId: string;
    input: ReviewEpisodeVersionRequest;
  }): Promise<{
    episode: EpisodeEntity;
    version: EpisodeVersionEntity;
  }> {
    const episode = await this.repos.episodes.findById(params.episodeId);
    if (!episode) {
      throw new NotFoundError("Episode not found.");
    }
    await requireOwnedUniverse(this.repos, episode.universeId, params.userId);

    const version = await this.repos.episodes.findVersionById(params.versionId);
    if (!version || version.episodeId !== episode.id) {
      throw new NotFoundError("Episode version not found for this episode.");
    }

    if ((version.generationStatus ?? "completed") !== "completed") {
      throw new ConflictError(
        `Cannot review episode version v${version.version} while generationStatus is '${version.generationStatus}'.`,
      );
    }

    if (version.isPublished && params.input.decision === "reject") {
      throw new ConflictError(
        "Cannot reject the canonical published version via alternate version review.",
      );
    }

    if (params.input.decision === "reject") {
      if (version.reviewStatus === "approved") {
        throw new ConflictError("Already approved version cannot be rejected.");
      }

      const updated = await this.uow.runInTransaction(async (tx) => {
        const updateData: Partial<
          Omit<EpisodeVersionEntity, "id" | "episodeId" | "version" | "createdAt">
        > = {
          reviewStatus: "rejected",
          reviewComment: params.input.comment ?? null,
        };
        const updatedVersion = tx.episodes.updateVersion
          ? await tx.episodes.updateVersion(version.id, updateData)
          : version;

        if (version.generationRunId) {
          const run = await tx.generationRuns.findById(version.generationRunId);
          if (run && run.status === "awaiting_review") {
            await tx.generationRuns.update(run.id, {
              status: "rejected",
              currentNode: "rejectConvertedVersion",
              completedAt: new Date(),
              result: {
                ...(run.result ?? {}),
                targetVersionId: version.id,
                reviewDecision: "rejected",
              },
            });
          }
        }

        await tx.auditLogs.create({
          userId: params.userId,
          universeId: episode.universeId,
          action: "EPISODE_VERSION_REJECTED",
          entityType: "episode_version",
          entityId: version.id,
          before: { reviewStatus: version.reviewStatus ?? "pending_review" },
          after: { reviewStatus: "rejected" },
          metadata: params.input.comment ? { comment: params.input.comment } : {},
        });

        return updatedVersion;
      });

      return { episode, version: updated };
    }

    // Approval path
    if (version.reviewStatus === "rejected" || version.reviewStatus === "superseded") {
      throw new ConflictError(
        `Cannot approve episode version in review status '${version.reviewStatus}'.`,
      );
    }

    if (version.storyPreservationReport && version.storyPreservationReport.blockerCount > 0) {
      throw new ConflictError(
        `Cannot approve converted version with ${version.storyPreservationReport.blockerCount} critical story-preservation failure(s). Regenerate the conversion first.`,
      );
    }

    if (
      version.qualityEvaluation?.formatValidation &&
      !version.qualityEvaluation.formatValidation.passed
    ) {
      throw new ConflictError(
        `Cannot approve converted version with ${version.qualityEvaluation.formatValidation.blockerCount} format validation blocker(s).`,
      );
    }

    if (version.continuityReport) {
      const unresolvedBlockers = version.continuityReport.findings.filter(
        (f) => f.severity === "blocker" && !f.acknowledgedAsIntentional,
      );
      if (unresolvedBlockers.length > 0) {
        throw new ConflictError(
          `Cannot approve converted version with ${unresolvedBlockers.length} unresolved continuity blocker(s).`,
        );
      }
    }

    if (version.reviewStatus === "approved" || version.isPublished) {
      return { episode, version };
    }

    let updatedContinuity: ContinuityReport | null = version.continuityReport;
    if (updatedContinuity && Object.keys(params.input.intentionalWarningNotes).length > 0) {
      updatedContinuity = {
        ...updatedContinuity,
        findings: updatedContinuity.findings.map((finding) => {
          const note = params.input.intentionalWarningNotes[finding.id];
          if (note && finding.severity !== "blocker") {
            return {
              ...finding,
              acknowledgedAsIntentional: true,
              intentionalNote: note,
            };
          }
          return finding;
        }),
      };
    }

    let updatedPreservation: StoryPreservationReport | null =
      version.storyPreservationReport ?? null;
    if (updatedPreservation && Object.keys(params.input.intentionalWarningNotes).length > 0) {
      updatedPreservation = {
        ...updatedPreservation,
        findings: updatedPreservation.findings.map((finding) => {
          const note = params.input.intentionalWarningNotes[finding.id];
          if (note && finding.severity !== "blocker") {
            return {
              ...finding,
              acknowledgedAsIntentional: true,
              intentionalNote: note,
            };
          }
          return finding;
        }),
      };
    }

    const updated = await this.uow.runInTransaction(async (tx) => {
      const now = new Date();
      const updatedVersion = tx.episodes.updateVersion
        ? await tx.episodes.updateVersion(version.id, {
            reviewStatus: "approved",
            approvedBy: params.userId,
            approvedAt: now,
            reviewComment: params.input.comment ?? null,
            ...(updatedContinuity !== version.continuityReport
              ? { continuityReport: updatedContinuity }
              : {}),
            ...(updatedPreservation !== version.storyPreservationReport
              ? { storyPreservationReport: updatedPreservation }
              : {}),
          })
        : version;

      if (version.generationRunId) {
        const run = await tx.generationRuns.findById(version.generationRunId);
        if (run && run.status === "awaiting_review") {
          await tx.generationRuns.update(run.id, {
            status: "approved",
            currentNode: "approveConvertedVersion",
            completedAt: now,
            result: {
              ...(run.result ?? {}),
              targetVersionId: version.id,
              reviewDecision: "approved",
            },
          });
        }
      }

      await tx.auditLogs.create({
        userId: params.userId,
        universeId: episode.universeId,
        action: "EPISODE_VERSION_APPROVED",
        entityType: "episode_version",
        entityId: version.id,
        before: { reviewStatus: version.reviewStatus ?? "pending_review" },
        after: {
          reviewStatus: "approved",
          outputFormat: resolveVersionOutputFormat(episode, version),
          sourceVersionId: version.sourceVersionId ?? null,
        },
        metadata: params.input.comment ? { comment: params.input.comment } : {},
      });

      return updatedVersion;
    });

    // Note: Parent episode status, canonical publishedVersionId, and original versions remain untouched.
    return { episode, version: updated };
  }

  async regenerateConvertedVersion(params: {
    userId: string;
    episodeId: string;
    versionId: string;
    input: RegenerateEpisodeVersionRequest;
    explicitIdempotencyKey?: string;
  }): Promise<{
    run: GenerationRunEntity;
    version: EpisodeVersionEntity;
    created: boolean;
  }> {
    const episode = await this.repos.episodes.findById(params.episodeId);
    if (!episode) {
      throw new NotFoundError("Episode not found.");
    }
    await requireOwnedUniverse(this.repos, episode.universeId, params.userId);

    const targetVersion = await this.repos.episodes.findVersionById(params.versionId);
    if (!targetVersion || targetVersion.episodeId !== episode.id) {
      throw new NotFoundError("Episode version not found for this episode.");
    }

    if (!targetVersion.sourceVersionId) {
      throw new ConflictError(
        "Only converted alternate-format versions can be regenerated via this endpoint.",
      );
    }

    if (
      targetVersion.generationStatus !== undefined &&
      ACTIVE_CONVERSION_STATUSES.has(targetVersion.generationStatus)
    ) {
      throw new ConflictError(
        `Conversion version v${targetVersion.version} is already in progress.`,
      );
    }

    if (targetVersion.reviewStatus === "approved" || targetVersion.isPublished) {
      throw new ConflictError(
        "Cannot regenerate an already approved version in place; start a new conversion if needed.",
      );
    }

    const targetFormat = resolveVersionOutputFormat(episode, targetVersion);
    const parsedTarget = canonicalOutputFormatSchema.parse(targetFormat);
    const sourceVersionId = targetVersion.sourceVersionId;

    // Supersede the prior pending_review version & cancel its awaiting_review run before queuing new conversion
    await this.uow.runInTransaction(async (tx) => {
      if (targetVersion.reviewStatus === "pending_review" && tx.episodes.updateVersion) {
        await tx.episodes.updateVersion(targetVersion.id, {
          reviewStatus: "superseded",
        });
      }
      if (targetVersion.generationRunId) {
        const priorRun = await tx.generationRuns.findById(targetVersion.generationRunId);
        if (priorRun && priorRun.status === "awaiting_review") {
          await tx.generationRuns.update(priorRun.id, {
            status: "cancelled",
            completedAt: new Date(),
          });
        }
      }
    });

    return this.requestFormatConversion({
      userId: params.userId,
      episodeId: episode.id,
      input: {
        sourceVersionId,
        targetFormat: parsedTarget,
        ...(params.input.narrativeConfig ? { narrativeConfig: params.input.narrativeConfig } : {}),
        ...(params.input.instructions ? { instructions: params.input.instructions } : {}),
      },
      ...(params.explicitIdempotencyKey
        ? { explicitIdempotencyKey: params.explicitIdempotencyKey }
        : params.input.idempotencyKey
          ? { explicitIdempotencyKey: params.input.idempotencyKey }
          : {}),
    });
  }
}

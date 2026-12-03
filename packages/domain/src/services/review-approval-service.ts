import type {
  ContinuityReport,
  KnowledgeSource,
  KnowledgeState,
  RelationshipTrustLevel,
  ReviewActionRequest,
  UpdateProposedChangeRequest,
} from "@story-engine/contracts";
import { ConflictError, NotFoundError, ValidationError } from "@story-engine/shared";
import type {
  EpisodeEntity,
  EpisodeVersionEntity,
  ProposedMemoryChangeEntity,
  RepositoryRegistry,
  UnitOfWork,
} from "../repositories.js";
import { normalizeRelationshipPair, resolveRelationshipScopeKey } from "../rules/universe-rules.js";
import { requireOwnedUniverse } from "./authorization.js";

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export class ReviewApprovalService {
  constructor(
    private readonly repos: RepositoryRegistry,
    private readonly uow: UnitOfWork,
  ) {}

  async listEpisodeProposals(
    userId: string,
    episodeId: string,
    versionId?: string,
  ): Promise<ProposedMemoryChangeEntity[]> {
    const episode = await this.repos.episodes.findById(episodeId);
    if (!episode) {
      throw new NotFoundError("Episode not found.");
    }
    await requireOwnedUniverse(this.repos, episode.universeId, userId);

    if (versionId) {
      return this.repos.proposedChanges.listByEpisodeVersion(episodeId, versionId);
    }
    if (episode.currentDraftVersion > 0) {
      const currentVersion = await this.repos.episodes.findVersionByNumber(
        episodeId,
        episode.currentDraftVersion,
      );
      if (currentVersion) {
        return this.repos.proposedChanges.listByEpisodeVersion(episodeId, currentVersion.id);
      }
    }
    return [];
  }

  async getOwnedProposal(
    userId: string,
    changeId: string,
  ): Promise<{ proposal: ProposedMemoryChangeEntity; episode: EpisodeEntity }> {
    const proposal = await this.repos.proposedChanges.findById(changeId);
    if (!proposal) {
      throw new NotFoundError("Proposed change not found.");
    }
    const episode = await this.repos.episodes.findById(proposal.episodeId);
    if (!episode) {
      throw new NotFoundError("Parent episode not found.");
    }
    await requireOwnedUniverse(this.repos, episode.universeId, userId);
    return { proposal, episode };
  }

  async editProposal(
    userId: string,
    changeId: string,
    input: UpdateProposedChangeRequest,
  ): Promise<ProposedMemoryChangeEntity> {
    const { proposal, episode } = await this.getOwnedProposal(userId, changeId);
    if (proposal.status === "approved" || proposal.status === "rejected") {
      throw new ConflictError("Finalized proposals cannot be edited.");
    }

    return this.uow.runInTransaction(async (tx) => {
      const updated = await tx.proposedChanges.update(changeId, {
        ...(input.scope !== undefined ? { scope: input.scope } : {}),
        ...(input.proposal !== undefined ? { proposal: input.proposal } : {}),
        ...(input.rationale !== undefined ? { rationale: input.rationale } : {}),
        ...(input.reviewNote !== undefined ? { reviewNote: input.reviewNote } : {}),
        status: "edited",
      });

      await tx.auditLogs.create({
        userId,
        universeId: episode.universeId,
        action: "PROPOSAL_EDITED",
        entityType: "proposed_memory_change",
        entityId: changeId,
        before: { scope: proposal.scope, status: proposal.status },
        after: { scope: updated.scope, status: updated.status },
        metadata: {},
      });

      return updated;
    });
  }

  async rejectProposal(
    userId: string,
    changeId: string,
    reviewNote?: string,
  ): Promise<ProposedMemoryChangeEntity> {
    const { proposal, episode } = await this.getOwnedProposal(userId, changeId);
    if (proposal.status === "approved") {
      throw new ConflictError("Already approved proposal cannot be rejected.");
    }

    return this.uow.runInTransaction(async (tx) => {
      const updated = await tx.proposedChanges.update(changeId, {
        status: "rejected",
        reviewedBy: userId,
        reviewedAt: new Date(),
        ...(reviewNote !== undefined ? { reviewNote } : {}),
      });

      await tx.auditLogs.create({
        userId,
        universeId: episode.universeId,
        action: "PROPOSAL_REJECTED",
        entityType: "proposed_memory_change",
        entityId: changeId,
        before: { status: proposal.status },
        after: { status: "rejected" },
        metadata: reviewNote ? { reviewNote } : {},
      });

      return updated;
    });
  }

  async approveProposal(
    userId: string,
    changeId: string,
    reviewNote?: string,
  ): Promise<ProposedMemoryChangeEntity> {
    const { proposal, episode } = await this.getOwnedProposal(userId, changeId);
    if (proposal.status === "rejected" || proposal.status === "superseded") {
      throw new ConflictError(`Cannot approve proposal in status '${proposal.status}'.`);
    }

    return this.uow.runInTransaction(async (tx) => {
      const freshProposal = await tx.proposedChanges.findById(changeId);
      if (!freshProposal) {
        throw new NotFoundError("Proposed change not found.");
      }

      const alreadyApplied = await tx.canonAndMemory.findCanonicalEventByProposalId(changeId);
      if (freshProposal.status === "approved" || alreadyApplied) {
        return freshProposal;
      }

      await this.applySingleProposalInTx(tx, {
        userId,
        episode,
        proposal: freshProposal,
        reviewNote,
      });

      const reloaded = await tx.proposedChanges.findById(changeId);
      if (!reloaded) {
        throw new NotFoundError("Proposed change vanished after approval.");
      }
      return reloaded;
    });
  }

  async publishEpisodeWithReview(params: {
    userId: string;
    episodeId: string;
    input: ReviewActionRequest;
  }): Promise<{
    episode: EpisodeEntity;
    publishedVersion: EpisodeVersionEntity;
    appliedProposalIds: string[];
    rejectedProposalIds: string[];
  }> {
    const episode = await this.repos.episodes.findById(params.episodeId);
    if (!episode) {
      throw new NotFoundError("Episode not found.");
    }
    await requireOwnedUniverse(this.repos, episode.universeId, params.userId);

    if (params.input.draftVersion !== episode.currentDraftVersion) {
      throw new ConflictError("Episode draft version is stale.", "STALE_VERSION");
    }

    const version = await this.repos.episodes.findVersionByNumber(
      episode.id,
      params.input.draftVersion,
    );
    if (!version) {
      throw new NotFoundError("Episode draft version not found.");
    }

    if (params.input.decision === "reject") {
      const updated = await this.uow.runInTransaction(async (tx) => {
        const nextEp = await tx.episodes.update(episode.id, { status: "rejected" });
        if (version.generationRunId) {
          await tx.generationRuns.update(version.generationRunId, {
            status: "rejected",
            completedAt: new Date(),
          });
        }
        const proposals = await tx.proposedChanges.listByEpisodeVersion(episode.id, version.id);
        for (const prop of proposals) {
          if (prop.status === "pending" || prop.status === "edited") {
            await tx.proposedChanges.update(prop.id, {
              status: "rejected",
              reviewedBy: params.userId,
              reviewedAt: new Date(),
              reviewNote: params.input.comment ?? "Episode rejected",
            });
          }
        }
        await tx.auditLogs.create({
          userId: params.userId,
          universeId: episode.universeId,
          action: "EPISODE_REJECTED",
          entityType: "episode",
          entityId: episode.id,
          before: { status: episode.status },
          after: { status: "rejected" },
          metadata: params.input.comment ? { comment: params.input.comment } : {},
        });
        return nextEp;
      });

      return {
        episode: updated,
        publishedVersion: version,
        appliedProposalIds: [],
        rejectedProposalIds: [],
      };
    }

    if (params.input.decision !== "approve") {
      throw new ValidationError("Publish review endpoint requires 'approve' or 'reject' decision.");
    }

    // Check continuity blockers before publishing
    const continuity = version.continuityReport;
    if (continuity) {
      const unresolvedBlockers = continuity.findings.filter(
        (f) => f.severity === "blocker" && !f.acknowledgedAsIntentional,
      );
      if (unresolvedBlockers.length > 0) {
        throw new ConflictError(
          `Cannot publish episode with ${unresolvedBlockers.length} unresolved continuity blocker(s).`,
        );
      }
    }

    const approvedSet = new Set(params.input.approvedProposalIds);
    const rejectedSet = new Set(params.input.rejectedProposalIds);
    for (const id of approvedSet) {
      if (rejectedSet.has(id)) {
        throw new ValidationError(`Proposal ${id} cannot be both approved and rejected.`);
      }
    }

    const versionProposals = await this.repos.proposedChanges.listByEpisodeVersion(
      episode.id,
      version.id,
    );
    const proposalMap = new Map(versionProposals.map((p) => [p.id, p]));

    for (const id of [...approvedSet, ...rejectedSet]) {
      const found = proposalMap.get(id);
      if (!found) {
        throw new ValidationError(`Proposal ${id} does not belong to this episode version.`);
      }
    }

    return this.uow.runInTransaction(async (tx) => {
      const lockedEp = await tx.episodes.updateDraftWithConcurrency(
        episode.id,
        params.input.draftVersion,
        {
          status: "published",
          publishedVersionId: version.id,
        },
      );
      if (!lockedEp) {
        throw new ConflictError("Episode draft changed concurrently.", "STALE_VERSION");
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

      const publishedVersion = await tx.episodes.markVersionPublished(
        version.id,
        updatedContinuity !== version.continuityReport ? updatedContinuity : undefined,
      );

      const appliedIds: string[] = [];
      const rejectedIds: string[] = [];

      for (const prop of versionProposals) {
        if (rejectedSet.has(prop.id)) {
          if (prop.status === "pending" || prop.status === "edited") {
            await tx.proposedChanges.update(prop.id, {
              status: "rejected",
              reviewedBy: params.userId,
              reviewedAt: new Date(),
              reviewNote: params.input.comment ?? "Rejected during episode review",
            });
            rejectedIds.push(prop.id);
          }
          continue;
        }

        if (approvedSet.has(prop.id)) {
          const alreadyApplied = await tx.canonAndMemory.findCanonicalEventByProposalId(prop.id);
          if (prop.status !== "approved" && !alreadyApplied) {
            await this.applySingleProposalInTx(tx, {
              userId: params.userId,
              episode: lockedEp,
              proposal: prop,
              reviewNote: params.input.comment,
            });
            appliedIds.push(prop.id);
          }
        }
      }

      if (lockedEp.roadmapItemId) {
        await tx.storyArcs.updateRoadmapItem(lockedEp.roadmapItemId, {
          status: "published",
        });
      }

      if (version.generationRunId) {
        await tx.generationRuns.update(version.generationRunId, {
          status: "approved",
          completedAt: new Date(),
        });
      }

      await tx.auditLogs.create({
        userId: params.userId,
        universeId: lockedEp.universeId,
        action: "EPISODE_PUBLISHED",
        entityType: "episode",
        entityId: lockedEp.id,
        before: { status: episode.status, publishedVersionId: episode.publishedVersionId },
        after: {
          status: "published",
          publishedVersionId: version.id,
          appliedProposalIds: appliedIds,
          rejectedProposalIds: rejectedIds,
        },
        metadata: updatedContinuity ? { intentionalWarningsAcknowledged: true } : {},
      });

      await tx.outbox.create({
        eventType: "MEMORY_INDEX_REQUESTED",
        aggregateType: "episode_version",
        aggregateId: version.id,
        payload: {
          universeId: lockedEp.universeId,
          sourceType: "episode_version",
          sourceId: version.id,
          sourceVersion: version.version,
        },
      });

      if (lockedEp.type === "arc_dependent" && lockedEp.storyArcId) {
        const arc = await tx.storyArcs.findById(lockedEp.storyArcId);
        if (arc) {
          if (arc.status === "approved") {
            await tx.storyArcs.updateWithVersion(arc.id, arc.currentVersion, {
              status: "active",
            });
          }
          if (arc.autoGenerationConfig.enabled) {
            await tx.outbox.create({
              eventType: "EPISODE_PUBLISHED_AUTO_CHECK",
              aggregateType: "story_arc",
              aggregateId: arc.id,
              payload: {
                universeId: lockedEp.universeId,
                storyArcId: arc.id,
                publishedEpisodeId: lockedEp.id,
              },
            });
          }
        }
      }

      return {
        episode: lockedEp,
        publishedVersion,
        appliedProposalIds: appliedIds,
        rejectedProposalIds: rejectedIds,
      };
    });
  }

  private async applySingleProposalInTx(
    tx: RepositoryRegistry,
    params: {
      userId: string;
      episode: EpisodeEntity;
      proposal: ProposedMemoryChangeEntity;
      reviewNote?: string | undefined;
    },
  ): Promise<void> {
    const { userId, episode, proposal } = params;
    if (proposal.scope === "PROPOSED") {
      throw new ValidationError(
        "Proposal with scope 'PROPOSED' must be assigned a concrete scope before approval.",
      );
    }

    const effectiveSequence = await tx.canonAndMemory.getNextEffectiveSequence(episode.universeId);
    const storyArcIdForScope = proposal.scope === "ARC" ? episode.storyArcId : null;
    const payloadData = asRecord(proposal.proposal);

    const canonicalEvent = await tx.canonAndMemory.createCanonicalEvent({
      universeId: episode.universeId,
      storyArcId: storyArcIdForScope,
      episodeId: episode.id,
      episodeVersionId: proposal.episodeVersionId,
      sourceProposalId: proposal.id,
      eventType: proposal.changeType,
      scope: proposal.scope,
      description:
        asString(payloadData["summary"]) ||
        asString(payloadData["description"]) ||
        proposal.rationale,
      payload: payloadData,
      effectiveSequence,
      approvedBy: userId,
    });

    switch (proposal.changeType) {
      case "CHARACTER_STATE_CHANGE": {
        if (proposal.targetEntityId) {
          const character = await tx.characters.findById(proposal.targetEntityId);
          if (character && character.universeId === episode.universeId) {
            const nextState = {
              ...character.currentState,
              ...asRecord(payloadData["currentState"]),
              ...(typeof payloadData["physicalCondition"] === "string"
                ? { physicalCondition: payloadData["physicalCondition"] }
                : {}),
              ...(typeof payloadData["emotionalState"] === "string"
                ? { emotionalState: payloadData["emotionalState"] }
                : {}),
              ...(typeof payloadData["locationId"] === "string"
                ? { locationId: payloadData["locationId"] }
                : {}),
            };
            const nextStatus =
              typeof payloadData["status"] === "string"
                ? (payloadData["status"] as typeof character.status)
                : character.status;
            await tx.characters.updateWithVersion(character.id, character.version, {
              currentState: nextState,
              status: nextStatus,
              version: character.version + 1,
            });
          }
        }
        break;
      }

      case "CHARACTER_KNOWLEDGE_CHANGE": {
        if (proposal.targetEntityId) {
          const character = await tx.characters.findById(proposal.targetEntityId);
          if (character && character.universeId === episode.universeId) {
            const scopeType = proposal.scope === "ARC" && episode.storyArcId ? "ARC" : "UNIVERSE";
            const scopeId = scopeType === "ARC" ? episode.storyArcId : null;
            await tx.canonAndMemory.createCharacterKnowledge({
              universeId: episode.universeId,
              characterId: character.id,
              canonicalEventId: canonicalEvent.id,
              factSummary:
                asString(payloadData["factSummary"]) ||
                asString(payloadData["summary"]) ||
                proposal.rationale,
              knowledgeState: asString(payloadData["knowledgeState"], "knows") as KnowledgeState,
              sourceType: asString(payloadData["sourceType"], "witnessed") as KnowledgeSource,
              sourceCharacterId:
                typeof payloadData["sourceCharacterId"] === "string"
                  ? payloadData["sourceCharacterId"]
                  : null,
              evidence: proposal.evidence,
              confidence: proposal.confidence,
              scopeType,
              scopeId,
              validUntil: null,
            });
          }
        }
        break;
      }

      case "RELATIONSHIP_TRANSITION": {
        const sourceId = asString(payloadData["sourceCharacterId"]);
        const targetId = asString(payloadData["targetCharacterId"]);
        const relId = proposal.targetEntityId;

        const existingRel = relId
          ? await tx.relationships.findById(relId)
          : sourceId && targetId
            ? await tx.relationships.findByPairAndScope({
                universeId: episode.universeId,
                ...normalizeRelationshipPair(
                  sourceId,
                  targetId,
                  Boolean(payloadData["isSymmetric"]),
                ),
                ...resolveRelationshipScopeKey(
                  proposal.scope === "ARC" && episode.storyArcId ? "ARC" : "UNIVERSE",
                  proposal.scope === "ARC" ? episode.storyArcId : null,
                ),
              })
            : null;

        if (existingRel && existingRel.universeId === episode.universeId) {
          const newState = {
            ...existingRel.currentState,
            ...(typeof payloadData["trustLevel"] === "string"
              ? { trustLevel: payloadData["trustLevel"] as RelationshipTrustLevel }
              : {}),
            ...(typeof payloadData["status"] === "string" ? { status: payloadData["status"] } : {}),
            ...(typeof payloadData["summary"] === "string"
              ? { summary: payloadData["summary"] }
              : {}),
            ...(Array.isArray(payloadData["tensions"])
              ? { tensions: asStringArray(payloadData["tensions"]) }
              : {}),
          };
          await tx.relationships.updateWithVersion(existingRel.id, existingRel.version, {
            currentState: newState,
            version: existingRel.version + 1,
          });
          await tx.relationships.addEvent({
            relationshipId: existingRel.id,
            eventId: canonicalEvent.id,
            previousState: existingRel.currentState,
            newState,
            reason: proposal.rationale,
            episodeId: episode.id,
          });
        }
        break;
      }

      case "PLOT_THREAD_CHANGE":
      case "UNRESOLVED_QUESTION": {
        if (proposal.targetEntityId) {
          const thread = await tx.canonAndMemory.findPlotThreadById(proposal.targetEntityId);
          if (thread && thread.universeId === episode.universeId) {
            const nextStatus = asString(payloadData["status"], thread.status);
            await tx.canonAndMemory.updatePlotThread(thread.id, {
              status: nextStatus as typeof thread.status,
              ...(nextStatus === "resolved" ? { resolvedByEpisodeId: episode.id } : {}),
              metadata: { ...thread.metadata, lastUpdatedByProposalId: proposal.id },
            });
            break;
          }
        }
        await tx.canonAndMemory.createPlotThread({
          universeId: episode.universeId,
          storyArcId: storyArcIdForScope,
          title: asString(payloadData["title"]) || proposal.targetEntityLabel || "New Story Thread",
          description: asString(payloadData["description"]) || proposal.rationale,
          status: asString(payloadData["status"], "active") as "active",
          introducedByEpisodeId: episode.id,
          resolvedByEpisodeId: null,
          metadata: { sourceProposalId: proposal.id },
        });
        break;
      }

      case "WORLD_RULE_ADDITION": {
        await tx.worldRules.create({
          universeId: episode.universeId,
          title: asString(payloadData["title"], proposal.targetEntityLabel ?? "New World Rule"),
          description: asString(payloadData["description"], proposal.rationale),
          category: asString(payloadData["category"], "General"),
          constraintType: asString(payloadData["constraintType"], "limited") as "limited",
          severity: asString(payloadData["severity"], "soft") as "soft",
          examples: asStringArray(payloadData["examples"]),
          isCanonical: proposal.scope === "UNIVERSE",
          version: 1,
        });
        break;
      }

      case "NEW_ENTITY": {
        const entityKind = asString(payloadData["entityKind"], proposal.targetEntityType);
        if (entityKind === "location") {
          await tx.locations.create({
            universeId: episode.universeId,
            name: asString(payloadData["name"], proposal.targetEntityLabel ?? "New Location"),
            description: asString(payloadData["description"], proposal.rationale),
            region: asString(payloadData["region"], "Unknown"),
            attributes: asRecord(payloadData["attributes"]),
            status: "active",
            version: 1,
          });
        } else if (entityKind === "character") {
          await tx.characters.create({
            universeId: episode.universeId,
            name: asString(payloadData["name"], proposal.targetEntityLabel ?? "New Character"),
            aliases: asStringArray(payloadData["aliases"]),
            role: asString(payloadData["role"], "Supporting Character"),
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
            voiceProfile: {
              voiceDescription: asString(payloadData["voiceDescription"], "Clear natural cadence."),
            },
            currentState: {
              locationId: null,
              physicalCondition: "healthy",
              emotionalState: "composed",
              possessions: [],
              injuries: [],
              activeGoals: [],
            },
            status: "active",
            version: 1,
          });
        }
        break;
      }

      case "WORLD_EVENT":
      case "SECRET_REVELATION":
        // Recorded in CanonicalEvent above.
        break;
    }

    await tx.proposedChanges.update(proposal.id, {
      status: "approved",
      reviewedBy: userId,
      reviewedAt: new Date(),
      ...(params.reviewNote !== undefined ? { reviewNote: params.reviewNote } : {}),
    });

    await tx.auditLogs.create({
      userId,
      universeId: episode.universeId,
      action: "PROPOSAL_APPROVED",
      entityType: "proposed_memory_change",
      entityId: proposal.id,
      before: { status: proposal.status },
      after: { status: "approved", canonicalEventId: canonicalEvent.id },
      metadata: { changeType: proposal.changeType, scope: proposal.scope },
    });

    await tx.outbox.create({
      eventType: "MEMORY_INDEX_REQUESTED",
      aggregateType: "canonical_event",
      aggregateId: canonicalEvent.id,
      payload: {
        universeId: episode.universeId,
        sourceType: "canonical_event",
        sourceId: canonicalEvent.id,
        sourceVersion: 1,
      },
    });
  }
}

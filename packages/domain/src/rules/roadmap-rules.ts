import { ValidationError } from "@story-engine/shared";
import type { EpisodeRoadmapItemEntity } from "../repositories.js";

export interface RoadmapValidationInputItem {
  id: string;
  sequence: number;
  dependencies: string[];
}

export function validateRoadmapIntegrity(items: RoadmapValidationInputItem[]): void {
  const seenSequences = new Set<number>();
  const itemById = new Map<string, RoadmapValidationInputItem>();

  for (const item of items) {
    if (seenSequences.has(item.sequence)) {
      throw new ValidationError(`Duplicate roadmap sequence number: ${item.sequence}.`);
    }
    seenSequences.add(item.sequence);
    if (itemById.has(item.id)) {
      throw new ValidationError(`Duplicate roadmap item ID: ${item.id}.`);
    }
    itemById.set(item.id, item);
  }

  for (const item of items) {
    for (const depId of item.dependencies) {
      if (depId === item.id) {
        throw new ValidationError(`Roadmap item ${item.id} cannot depend on itself.`);
      }
      const depItem = itemById.get(depId);
      if (!depItem) {
        throw new ValidationError(
          `Roadmap item ${item.id} references unknown dependency ${depId}.`,
        );
      }
      if (depItem.sequence >= item.sequence) {
        throw new ValidationError(
          `Roadmap item sequence ${item.sequence} cannot depend on later or equal sequence ${depItem.sequence}.`,
        );
      }
    }
  }

  // Detect any dependency cycles defensively using DFS
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new ValidationError(`Dependency cycle detected in story arc roadmap involving ${id}.`);
    }
    visiting.add(id);
    const node = itemById.get(id);
    if (node) {
      for (const depId of node.dependencies) {
        visit(depId);
      }
    }
    visiting.delete(id);
    visited.add(id);
  };

  for (const item of items) {
    visit(item.id);
  }
}

export function areRoadmapDependenciesSatisfied(
  item: EpisodeRoadmapItemEntity,
  allItems: EpisodeRoadmapItemEntity[],
): { satisfied: boolean; unmetDependencyIds: string[] } {
  const byId = new Map(allItems.map((entry) => [entry.id, entry]));
  const unmet: string[] = [];

  for (const depId of item.dependencies) {
    const dep = byId.get(depId);
    if (!dep || (dep.status !== "approved" && dep.status !== "published")) {
      unmet.push(depId);
    }
  }

  return {
    satisfied: unmet.length === 0,
    unmetDependencyIds: unmet,
  };
}

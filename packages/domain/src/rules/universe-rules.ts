import type { RelationshipScope } from "@story-engine/contracts";
import { ValidationError } from "@story-engine/shared";

export function slugifyName(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug.slice(0, 80) : "universe";
}

export function normalizeRelationshipPair(
  sourceCharacterId: string,
  targetCharacterId: string,
  isSymmetric: boolean,
): { sourceCharacterId: string; targetCharacterId: string } {
  if (sourceCharacterId === targetCharacterId) {
    throw new ValidationError(
      "A character relationship cannot reference the same character twice.",
    );
  }

  if (isSymmetric && sourceCharacterId > targetCharacterId) {
    return {
      sourceCharacterId: targetCharacterId,
      targetCharacterId: sourceCharacterId,
    };
  }

  return { sourceCharacterId, targetCharacterId };
}

export function resolveRelationshipScopeKey(
  scopeType: RelationshipScope,
  scopeId: string | null | undefined,
): { scopeType: RelationshipScope; scopeId: string | null; scopeKey: string } {
  if (scopeType === "ARC") {
    if (!scopeId) {
      throw new ValidationError("scopeId is required for ARC-scoped relationships.");
    }
    return { scopeType: "ARC", scopeId, scopeKey: scopeId };
  }
  return { scopeType: "UNIVERSE", scopeId: null, scopeKey: "UNIVERSE" };
}

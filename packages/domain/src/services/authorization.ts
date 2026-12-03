import { ForbiddenError, NotFoundError } from "@story-engine/shared";
import type { RepositoryRegistry, UniverseEntity } from "../repositories.js";

export async function requireOwnedUniverse(
  repos: Pick<RepositoryRegistry, "universes">,
  universeId: string,
  userId: string,
): Promise<UniverseEntity> {
  const universe = await repos.universes.findById(universeId);
  if (!universe) {
    throw new NotFoundError("Universe not found.");
  }
  if (universe.ownerId !== userId) {
    throw new ForbiddenError("You do not have permission to access this universe.");
  }
  return universe;
}

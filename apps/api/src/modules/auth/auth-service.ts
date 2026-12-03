import { createHash, randomBytes } from "node:crypto";
import type {
  AuthSessionResponse,
  LoginRequest,
  RegisterRequest,
  UserPublic,
} from "@story-engine/contracts";
import type {
  RepositoryRegistry,
  SessionEntity,
  UnitOfWork,
  UserEntity,
} from "@story-engine/domain";
import {
  ConflictError,
  UnauthorizedError,
  hashPassword,
  verifyPassword,
} from "@story-engine/shared";

export interface AuthenticatedContext {
  user: UserEntity;
  session: SessionEntity;
}

export function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function toPublicUser(user: UserEntity): UserPublic {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export class AuthService {
  constructor(
    private readonly repos: RepositoryRegistry,
    private readonly uow: UnitOfWork,
    private readonly sessionTtlHours: number,
  ) {}

  async register(
    input: RegisterRequest,
    meta: { userAgent?: string | undefined; ipAddress?: string | undefined },
  ): Promise<{ response: AuthSessionResponse; rawSessionToken: string }> {
    const existing = await this.repos.users.findByEmail(input.email);
    if (existing) {
      throw new ConflictError("An account with that email already exists.");
    }

    const passwordHash = await hashPassword(input.password);
    const rawSessionToken = randomBytes(32).toString("base64url");
    const csrfToken = randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + this.sessionTtlHours * 3600 * 1000);

    const user = await this.uow.runInTransaction(async (tx) => {
      const created = await tx.users.create({
        email: input.email,
        passwordHash,
        displayName: input.displayName,
      });

      await tx.sessions.create({
        userId: created.id,
        tokenHash: hashSessionToken(rawSessionToken),
        csrfToken,
        expiresAt,
        userAgent: meta.userAgent ?? null,
        ipAddress: meta.ipAddress ?? null,
      });

      await tx.auditLogs.create({
        userId: created.id,
        universeId: null,
        action: "USER_REGISTERED",
        entityType: "user",
        entityId: created.id,
        before: null,
        after: { email: created.email },
        metadata: {},
      });

      return created;
    });

    return {
      response: {
        user: toPublicUser(user),
        csrfToken,
      },
      rawSessionToken,
    };
  }

  async login(
    input: LoginRequest,
    meta: { userAgent?: string | undefined; ipAddress?: string | undefined },
  ): Promise<{ response: AuthSessionResponse; rawSessionToken: string }> {
    const user = await this.repos.users.findByEmail(input.email);
    if (!user) {
      throw new UnauthorizedError("Invalid email or password.");
    }

    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedError("Invalid email or password.");
    }

    const rawSessionToken = randomBytes(32).toString("base64url");
    const csrfToken = randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + this.sessionTtlHours * 3600 * 1000);

    await this.repos.sessions.create({
      userId: user.id,
      tokenHash: hashSessionToken(rawSessionToken),
      csrfToken,
      expiresAt,
      userAgent: meta.userAgent ?? null,
      ipAddress: meta.ipAddress ?? null,
    });

    return {
      response: {
        user: toPublicUser(user),
        csrfToken,
      },
      rawSessionToken,
    };
  }

  async authenticateSession(rawToken: string): Promise<AuthenticatedContext | null> {
    if (!rawToken || rawToken.length < 16) return null;
    const session = await this.repos.sessions.findActiveByTokenHash(hashSessionToken(rawToken));
    if (!session) return null;
    const user = await this.repos.users.findById(session.userId);
    if (!user) return null;
    return { user, session };
  }

  async logout(sessionId: string): Promise<void> {
    await this.repos.sessions.revokeById(sessionId);
  }
}

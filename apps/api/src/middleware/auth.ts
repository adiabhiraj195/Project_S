import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { ForbiddenError, UnauthorizedError, withLogContext } from "@story-engine/shared";
import type { AuthService, AuthenticatedContext } from "../modules/auth/auth-service.js";
import "../types/express.js";

export const SESSION_COOKIE_NAME = "se_session";
export const CSRF_COOKIE_NAME = "se_csrf";

function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function createAuthMiddleware(authService: AuthService, allowedOrigins: string[]) {
  const originSet = new Set(allowedOrigins.map((o) => o.trim()).filter(Boolean));

  const requireAuth = (req: Request, _res: Response, next: NextFunction): void => {
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    const rawToken = cookies?.[SESSION_COOKIE_NAME];
    if (!rawToken) {
      next(new UnauthorizedError("Authentication required."));
      return;
    }

    void authService
      .authenticateSession(rawToken)
      .then((authCtx) => {
        if (!authCtx) {
          next(new UnauthorizedError("Session is invalid or expired."));
          return;
        }
        req.auth = authCtx;
        req.log = withLogContext(req.log, { userId: authCtx.user.id });
        next();
      })
      .catch(next);
  };

  const requireCsrf = (req: Request, _res: Response, next: NextFunction): void => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
      next();
      return;
    }

    const origin = req.header("origin");
    if (origin && originSet.size > 0 && !originSet.has(origin)) {
      next(new ForbiddenError("Cross-origin request rejected."));
      return;
    }

    if (!req.auth) {
      next(new UnauthorizedError("Authentication required."));
      return;
    }

    const headerToken = req.header("x-csrf-token");
    if (!headerToken || !safeStringEqual(headerToken, req.auth.session.csrfToken)) {
      next(new ForbiddenError("Invalid or missing CSRF token."));
      return;
    }

    next();
  };

  return { requireAuth, requireCsrf };
}

export function getAuthContext(req: Request): AuthenticatedContext {
  if (!req.auth) {
    throw new UnauthorizedError("Authentication required.");
  }
  return req.auth;
}

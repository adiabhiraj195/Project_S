import { Router, type Response } from "express";
import { loginRequestSchema, registerRequestSchema } from "@story-engine/contracts";
import { asyncHandler } from "../../middleware/async-handler.js";
import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  getAuthContext,
  type createAuthMiddleware,
} from "../../middleware/auth.js";
import { createRateLimiter } from "../../middleware/rate-limit.js";
import { parseWithSchema } from "../../middleware/validate.js";
import { toPublicUser, type AuthService } from "./auth-service.js";

function setSessionCookies(
  res: Response,
  rawSessionToken: string,
  csrfToken: string,
  options: { cookieSecure: boolean; sessionTtlHours: number },
): void {
  const maxAge = options.sessionTtlHours * 3600 * 1000;
  res.cookie(SESSION_COOKIE_NAME, rawSessionToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: options.cookieSecure,
    path: "/",
    maxAge,
  });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    sameSite: "lax",
    secure: options.cookieSecure,
    path: "/",
    maxAge,
  });
}

function clearSessionCookies(res: Response, cookieSecure: boolean): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure,
    path: "/",
  });
  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    sameSite: "lax",
    secure: cookieSecure,
    path: "/",
  });
}

export function createAuthRouter(params: {
  authService: AuthService;
  authMiddleware: ReturnType<typeof createAuthMiddleware>;
  cookieSecure: boolean;
  sessionTtlHours: number;
  authRateLimitMax?: number;
}): Router {
  const router = Router();
  const authLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: params.authRateLimitMax ?? 30,
  });

  router.post(
    "/register",
    authLimiter,
    asyncHandler(async (req, res) => {
      const input = parseWithSchema(registerRequestSchema, req.body);
      const { response, rawSessionToken } = await params.authService.register(input, {
        userAgent: req.header("user-agent"),
        ipAddress: req.ip,
      });

      setSessionCookies(res, rawSessionToken, response.csrfToken, {
        cookieSecure: params.cookieSecure,
        sessionTtlHours: params.sessionTtlHours,
      });

      res.status(201).json({ data: response });
    }),
  );

  router.post(
    "/login",
    authLimiter,
    asyncHandler(async (req, res) => {
      const input = parseWithSchema(loginRequestSchema, req.body);
      const { response, rawSessionToken } = await params.authService.login(input, {
        userAgent: req.header("user-agent"),
        ipAddress: req.ip,
      });

      setSessionCookies(res, rawSessionToken, response.csrfToken, {
        cookieSecure: params.cookieSecure,
        sessionTtlHours: params.sessionTtlHours,
      });

      res.status(200).json({ data: response });
    }),
  );

  router.post(
    "/logout",
    params.authMiddleware.requireAuth,
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const ctx = getAuthContext(req);
      await params.authService.logout(ctx.session.id);
      clearSessionCookies(res, params.cookieSecure);
      res.status(200).json({ data: { loggedOut: true } });
    }),
  );

  router.get(
    "/me",
    params.authMiddleware.requireAuth,
    asyncHandler(async (req, res) => {
      const ctx = getAuthContext(req);
      res.status(200).json({
        data: {
          user: toPublicUser(ctx.user),
          csrfToken: ctx.session.csrfToken,
        },
      });
      return Promise.resolve();
    }),
  );

  return router;
}

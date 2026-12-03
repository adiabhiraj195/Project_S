import type { Request } from "express";
import type { AppLogger } from "@story-engine/shared";
import type { AuthenticatedContext } from "../modules/auth/auth-service.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      log: AppLogger;
      auth?: AuthenticatedContext;
    }
  }
}

export type AuthenticatedRequest = Request;

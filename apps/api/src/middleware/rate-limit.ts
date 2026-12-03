import rateLimit from "express-rate-limit";
import { RateLimitError } from "@story-engine/shared";

export function createRateLimiter(options: { windowMs: number; max: number }) {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new RateLimitError("Too many requests. Please slow down and try again shortly."));
    },
  });
}

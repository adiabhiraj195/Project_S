import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { NotFoundError, ValidationError, toPublicError } from "@story-engine/shared";
import "../types/express.js";

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(`Route ${req.method} ${req.path} was not found.`));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = req.requestId || "unknown";

  if (err instanceof ZodError) {
    const validationErr = new ValidationError("Request validation failed.", {
      issues: err.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
    const publicErr = toPublicError(validationErr, requestId);
    req.log.warn({ errorCode: validationErr.code }, "request_validation_failed");
    res.status(publicErr.statusCode).json(publicErr.body);
    return;
  }

  const publicErr = toPublicError(err, requestId);

  if (publicErr.statusCode >= 500) {
    req.log.error(
      {
        errorCode: publicErr.body.error.code,
        errName: err instanceof Error ? err.name : typeof err,
      },
      "unhandled_api_error",
    );
  } else {
    req.log.warn({ errorCode: publicErr.body.error.code }, "handled_api_error");
  }

  res.status(publicErr.statusCode).json(publicErr.body);
}

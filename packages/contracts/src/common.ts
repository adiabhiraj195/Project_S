import { z } from "zod";

export const uuidSchema = z.string().uuid();

export const stableIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(
    /^[a-zA-Z0-9._:-]+$/,
    "ID must contain only alphanumeric characters, '.', '_', ':', or '-'",
  );

export const nonEmptyStringSchema = z.string().trim().min(1);

export const paginationQuerySchema = z.object({
  cursor: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const paginationMetaSchema = z.object({
  limit: z.number().int().positive(),
  nextCursor: uuidSchema.nullable(),
  hasMore: z.boolean(),
  totalCount: z.number().int().nonnegative().optional(),
});

export type PaginationMeta = z.infer<typeof paginationMetaSchema>;

export const apiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z.record(z.unknown()).optional(),
  }),
});

export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;

export function createSuccessEnvelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    data: dataSchema,
    meta: z.record(z.unknown()).optional(),
  });
}

export const healthCheckResponseSchema = z.object({
  status: z.enum(["ok", "degraded", "unavailable"]),
  service: z.string(),
  timestamp: z.string(),
  checks: z
    .object({
      database: z.enum(["ok", "error"]).optional(),
      redis: z.enum(["ok", "error"]).optional(),
    })
    .optional(),
});

export type HealthCheckResponse = z.infer<typeof healthCheckResponseSchema>;

export const reviewDecisionSchema = z.enum(["approve", "reject", "regenerate"]);
export type ReviewDecision = z.infer<typeof reviewDecisionSchema>;

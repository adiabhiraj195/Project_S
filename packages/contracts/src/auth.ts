import { z } from "zod";
import { nonEmptyStringSchema, uuidSchema } from "./common.js";

export const registerRequestSchema = z.object({
  email: z.string().trim().email("Valid email address is required").max(255).toLowerCase(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
  displayName: nonEmptyStringSchema.max(100),
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: z.string().trim().email("Valid email address is required").max(255).toLowerCase(),
  password: z.string().min(1, "Password is required").max(128),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const userPublicSchema = z.object({
  id: uuidSchema,
  email: z.string().email(),
  displayName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type UserPublic = z.infer<typeof userPublicSchema>;

export const authSessionResponseSchema = z.object({
  user: userPublicSchema,
  csrfToken: z.string().min(16),
});

export type AuthSessionResponse = z.infer<typeof authSessionResponseSchema>;

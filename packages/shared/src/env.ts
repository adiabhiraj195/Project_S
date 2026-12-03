import { z } from "zod";

const nodeEnvSchema = z.enum(["development", "test", "production"]).default("development");
const logLevelSchema = z
  .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
  .default("info");

const booleanFlagSchema = z
  .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
  .transform((value) => value === true || value === "true" || value === "1");

const nonEmptyUrlSchema = z.string().url("Must be a valid URL");

export const databaseEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
});

export const aiEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema,
  LLM_PROVIDER: z.enum(["openai", "anthropic", "google", "bedrock"]).default("bedrock"),
  LLM_MODEL: z.string().min(1).default("openai.gpt-oss-120b-1:0"),
  LLM_MAX_TOKENS: z.coerce.number().int().positive().max(65536).default(4096),
  AWS_REGION: z
    .string()
    .trim()
    .optional()
    .default("us-east-1")
    .transform((val) => (val.length > 0 ? val : "us-east-1")),
  AWS_ACCESS_KEY_ID: z.string().optional().default(""),
  AWS_SECRET_ACCESS_KEY: z.string().optional().default(""),
  AWS_SESSION_TOKEN: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  GOOGLE_API_KEY: z.string().optional().default(""),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().max(300000).default(60000),
  LLM_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
  EMBEDDING_PROVIDER: z.enum(["openai", "google"]).default("openai"),
  EMBEDDING_MODEL: z.string().min(1).default("text-embedding-3-small"),
  EMBEDDING_API_KEY: z.string().optional().default(""),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(1536),
  TTS_PROVIDER: z.enum(["none", "openai"]).default("none"),
  TTS_API_KEY: z.string().optional().default(""),
  TTS_MODEL: z.string().min(1).default("gpt-4o-mini-tts"),
  LANGSMITH_TRACING: booleanFlagSchema.default(false),
  LANGSMITH_TRACING_V2: booleanFlagSchema.optional(),
  LANGCHAIN_TRACING_V2: booleanFlagSchema.optional(),
  LANGCHAIN_TRACING: booleanFlagSchema.optional(),
  LANGSMITH_API_KEY: z.string().optional().default(""),
  LANGCHAIN_API_KEY: z.string().optional().default(""),
  LANGSMITH_PROJECT: z.string().optional().default("story-engine"),
  LANGCHAIN_PROJECT: z.string().optional().default(""),
  LANGSMITH_ENDPOINT: z.string().optional().default(""),
  LANGCHAIN_ENDPOINT: z.string().optional().default(""),
});

export const apiEnvSchema = databaseEnvSchema.extend({
  LOG_LEVEL: logLevelSchema,
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  APP_BASE_URL: nonEmptyUrlSchema.default("http://localhost:3000"),
  CORS_ORIGIN: z.string().min(1).default("http://localhost:3000"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters long"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().max(720).default(168),
  COOKIE_SECURE: booleanFlagSchema.default(false),
  TTS_PROVIDER: z.enum(["none", "openai"]).default("none"),
  TTS_API_KEY: z.string().optional().default(""),
  TTS_MODEL: z.string().min(1).default("gpt-4o-mini-tts"),
});

export const workerEnvSchema = databaseEnvSchema.merge(aiEnvSchema).extend({
  LOG_LEVEL: logLevelSchema,
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  WORKER_CONCURRENCY_UNIVERSE: z.coerce.number().int().min(1).max(20).default(2),
  WORKER_CONCURRENCY_ARC: z.coerce.number().int().min(1).max(20).default(2),
  WORKER_CONCURRENCY_EPISODE: z.coerce.number().int().min(1).max(20).default(2),
  WORKER_CONCURRENCY_MEMORY: z.coerce.number().int().min(1).max(20).default(4),
  WORKER_CONCURRENCY_OUTBOX: z.coerce.number().int().min(1).max(20).default(2),
  WORKER_SHUTDOWN_GRACE_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
});

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;
export type AiEnv = z.infer<typeof aiEnvSchema>;
export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

function formatEnvIssues(issues: z.ZodIssue[]): string {
  return issues.map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`).join("; ");
}

export function parseEnv<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  source: NodeJS.ProcessEnv = process.env,
): z.infer<TSchema> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration: ${formatEnvIssues(result.error.issues)}`);
  }
  return result.data as z.infer<TSchema>;
}

export function loadDatabaseEnv(source: NodeJS.ProcessEnv = process.env): DatabaseEnv {
  return parseEnv(databaseEnvSchema, source);
}

export function loadAiEnv(source: NodeJS.ProcessEnv = process.env): AiEnv {
  return parseEnv(aiEnvSchema, source);
}

export function loadApiEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  return parseEnv(apiEnvSchema, source);
}

export function loadWorkerEnv(source: NodeJS.ProcessEnv = process.env): WorkerEnv {
  return parseEnv(workerEnvSchema, source);
}

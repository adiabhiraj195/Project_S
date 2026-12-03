import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";

export interface LogContext {
  requestId?: string;
  userId?: string;
  generationRunId?: string;
  jobId?: string;
  workflowType?: string;
  nodeName?: string;
  provider?: string;
  model?: string;
  durationMs?: number;
  errorCode?: string;
  [key: string]: unknown;
}

const REDACTED_PATHS = [
  "password",
  "passwordHash",
  "authorization",
  "cookie",
  "set-cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers['set-cookie']",
  "token",
  "apiKey",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GOOGLE_API_KEY",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_BEARER_TOKEN_BEDROCK",
  "EMBEDDING_API_KEY",
  "TTS_API_KEY",
  "LANGSMITH_API_KEY",
  "LANGCHAIN_API_KEY",
  "AUTH_SECRET",
  "secret",
  "secretAccessKey",
  "sessionToken",
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.apiKey",
  "*.secret",
  "*.secretAccessKey",
  "*.sessionToken",
];

export type AppLogger = Logger;

export function createLogger(options: {
  service: string;
  level?: string;
  baseContext?: LogContext;
  destination?: DestinationStream;
}): AppLogger {
  const loggerOptions: LoggerOptions = {
    level: options.level ?? process.env["LOG_LEVEL"] ?? "info",
    redact: {
      paths: REDACTED_PATHS,
      censor: "[REDACTED]",
    },
    base: {
      service: options.service,
      ...options.baseContext,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level(label) {
        return { level: label };
      },
    },
  };

  return options.destination ? pino(loggerOptions, options.destination) : pino(loggerOptions);
}

export function withLogContext(logger: AppLogger, context: LogContext): AppLogger {
  return logger.child(context);
}

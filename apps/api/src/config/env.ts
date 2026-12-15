import { z } from 'zod';

const port = z.coerce.number().int().min(1).max(65535);
const positiveInt = z.coerce.number().int().positive();
const nonNegativeInt = z.coerce.number().int().min(0);
const bool = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((value) => value === true || value === 'true' || value === '1');

/**
 * Environment contract for apps/api (API process and worker process).
 * Defaults are the product-owner approved values (docs/DECISIONS.md). Override via env.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_PRETTY: bool.default(false),
  API_PORT: port.default(3001),

  DATABASE_URL: z.string().url().startsWith('postgres'),
  REDIS_URL: z.string().url().startsWith('redis'),
  AI_ENGINE_URL: z.string().url().default('http://localhost:8000'),
  AI_ENGINE_TIMEOUT_MS: positiveInt.default(300_000),
  AI_ENGINE_EXTRACT_TIMEOUT_MS: positiveInt.default(60_000),

  // --- HTTP edge
  /** Browser origins allowed to send mutating requests (comma separated). */
  WEB_ORIGINS: z
    .string()
    .default('http://localhost:3000,http://localhost:3100')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  /**
   * Number of trusted reverse proxies in front of the API that set X-Forwarded-For.
   * 0 = none: per-IP rate limits are disabled because the client IP is unknown (ADR-0021).
   */
  TRUST_PROXY_HOPS: nonNegativeInt.default(0),

  // --- Sessions (ADR-0008, ADR-0014, ADR-0017)
  TOKEN_PEPPER: z.string().min(32, 'TOKEN_PEPPER must be at least 32 characters'),
  SESSION_COOKIE_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .default('tp_session'),
  COOKIE_SECURE: bool.default(true),
  SESSION_TTL_DAYS: positiveInt.default(90),
  SESSION_REFRESH_INTERVAL_HOURS: positiveInt.default(24),
  SESSION_TOUCH_INTERVAL_MINUTES: positiveInt.default(60),

  // --- Limits (ADR-0006, ADR-0019)
  LIMIT_MANUAL_TEXT_MAX_CHARS: positiveInt.default(50_000),
  LIMIT_UPLOAD_TEXT_MAX_CHARS: positiveInt.default(200_000),
  LIMIT_UPLOAD_MAX_BYTES: positiveInt.default(10 * 1024 * 1024),
  LIMIT_UPLOAD_MAX_PAGES: positiveInt.default(50),
  LIMIT_REQUIREMENT_ITEMS_PER_GENERATION: positiveInt.default(200),
  LIMIT_TEST_CASES_PER_GENERATION: positiveInt.default(100),
  LIMIT_CHUNK_INPUT_TOKENS: positiveInt.default(8_000),
  LIMIT_PROJECTS_PER_SESSION: positiveInt.default(100),

  QUOTA_ACTIVE_GENERATIONS_PER_REQUIREMENT: positiveInt.default(1),
  QUOTA_ACTIVE_GENERATIONS_PER_PROJECT: positiveInt.default(3),
  QUOTA_GENERATIONS_PER_PROJECT_PER_DAY: positiveInt.default(30),

  // --- Rate limits (ADR-0021)
  RATE_LIMIT_ENABLED: bool.default(true),
  /** Redis key prefix for rate-limit counters (tests use a unique prefix per run). */
  RATE_LIMIT_KEY_PREFIX: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .default('rl'),
  RATE_LIMIT_DEFAULT_PER_MINUTE: positiveInt.default(300),
  RATE_LIMIT_SESSION_CREATE_PER_IP_PER_HOUR: positiveInt.default(20),
  RATE_LIMIT_SESSION_CREATE_GLOBAL_PER_MINUTE: positiveInt.default(120),
  RATE_LIMIT_EXCHANGE_PER_SESSION_PER_MINUTE: positiveInt.default(5),
  RATE_LIMIT_EXCHANGE_PER_IP_PER_15_MINUTES: positiveInt.default(10),
  /** Global fallback so exchange stays bounded when the client IP is unknown (ADR-0021). */
  RATE_LIMIT_EXCHANGE_GLOBAL_PER_MINUTE: positiveInt.default(120),
  RATE_LIMIT_UPLOADS_PER_SESSION_PER_HOUR: positiveInt.default(20),
  RATE_LIMIT_PREVIEWS_PER_SESSION_PER_HOUR: positiveInt.default(60),

  // --- Retention (ADR-0006, ADR-0022)
  RETENTION_UPLOAD_DAYS: positiveInt.default(30),
  RETENTION_EXPORT_DAYS: positiveInt.default(7),
  RETENTION_UNATTACHED_UPLOAD_HOURS: positiveInt.default(24),
  RETENTION_EXPIRED_SESSION_DAYS: positiveInt.default(30),
  CLEANUP_CRON: z.string().default('0 3 * * *'),

  // --- Storage (ADR-0022)
  STORAGE_PROVIDER: z.enum(['local']).default('local'),
  STORAGE_DIR: z.string().default('./storage'),
});

export type Env = z.infer<typeof envSchema>;

/** Rules across settings. */
const envRules = envSchema.superRefine((env, ctx) => {
  if (env.NODE_ENV === 'production' && !env.COOKIE_SECURE) {
    ctx.addIssue({
      code: 'custom',
      path: ['COOKIE_SECURE'],
      message: 'COOKIE_SECURE=false is not allowed when NODE_ENV=production',
    });
  }
});

/** Used by ConfigModule.forRoot({ validate }). Fails fast with a readable message. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envRules.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}

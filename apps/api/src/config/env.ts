import { z } from 'zod';

const port = z.coerce.number().int().min(1).max(65535);
const positiveInt = z.coerce.number().int().positive();

/**
 * Environment contract for apps/api (API process and worker process).
 * Defaults for limits/quotas/retention are the product-owner approved values
 * (docs/DECISIONS.md, ADR-0006). Override any of them via env.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'verbose']).default('info'),
  API_PORT: port.default(3001),

  DATABASE_URL: z.string().url().startsWith('postgres'),
  REDIS_URL: z.string().url().startsWith('redis'),
  AI_ENGINE_URL: z.string().url().default('http://localhost:8000'),
  AI_ENGINE_TIMEOUT_MS: positiveInt.default(300_000),

  TOKEN_PEPPER: z.string().min(32, 'TOKEN_PEPPER must be at least 32 characters'),
  SESSION_COOKIE_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .default('tp_session'),
  SESSION_TTL_DAYS: positiveInt.default(90),

  LIMIT_MANUAL_TEXT_MAX_CHARS: positiveInt.default(50_000),
  LIMIT_UPLOAD_MAX_BYTES: positiveInt.default(10 * 1024 * 1024),
  LIMIT_UPLOAD_MAX_PAGES: positiveInt.default(50),
  LIMIT_REQUIREMENT_ITEMS_PER_GENERATION: positiveInt.default(200),
  LIMIT_TEST_CASES_PER_GENERATION: positiveInt.default(100),
  LIMIT_CHUNK_INPUT_TOKENS: positiveInt.default(8_000),

  QUOTA_ACTIVE_GENERATIONS_PER_REQUIREMENT: positiveInt.default(1),
  QUOTA_ACTIVE_GENERATIONS_PER_PROJECT: positiveInt.default(3),
  QUOTA_GENERATIONS_PER_PROJECT_PER_DAY: positiveInt.default(30),

  RETENTION_UPLOAD_DAYS: positiveInt.default(30),
  RETENTION_EXPORT_DAYS: positiveInt.default(7),

  STORAGE_DIR: z.string().default('./storage'),
});

export type Env = z.infer<typeof envSchema>;

/** Used by ConfigModule.forRoot({ validate }). Fails fast with a readable message. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}

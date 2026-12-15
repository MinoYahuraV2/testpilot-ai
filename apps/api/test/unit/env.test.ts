import { describe, expect, it } from 'vitest';
import { envSchema, validateEnv } from '../../src/config/env.js';

const required = {
  DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
  REDIS_URL: 'redis://localhost:6379',
  TOKEN_PEPPER: 'x'.repeat(32),
};

describe('validateEnv', () => {
  it('applies the approved limit, quota and retention defaults', () => {
    const env = validateEnv(required);
    expect(env).toMatchObject({
      API_PORT: 3001,
      LIMIT_MANUAL_TEXT_MAX_CHARS: 50_000,
      LIMIT_UPLOAD_MAX_BYTES: 10_485_760,
      LIMIT_UPLOAD_MAX_PAGES: 50,
      LIMIT_REQUIREMENT_ITEMS_PER_GENERATION: 200,
      LIMIT_TEST_CASES_PER_GENERATION: 100,
      LIMIT_CHUNK_INPUT_TOKENS: 8_000,
      QUOTA_ACTIVE_GENERATIONS_PER_REQUIREMENT: 1,
      QUOTA_ACTIVE_GENERATIONS_PER_PROJECT: 3,
      QUOTA_GENERATIONS_PER_PROJECT_PER_DAY: 30,
      RETENTION_UPLOAD_DAYS: 30,
      RETENTION_EXPORT_DAYS: 7,
    });
  });

  it('coerces numeric overrides from strings', () => {
    expect(validateEnv({ ...required, QUOTA_GENERATIONS_PER_PROJECT_PER_DAY: '5' })).toMatchObject({
      QUOTA_GENERATIONS_PER_PROJECT_PER_DAY: 5,
    });
  });

  it('rejects a short TOKEN_PEPPER', () => {
    expect(() => validateEnv({ ...required, TOKEN_PEPPER: 'short' })).toThrow(/TOKEN_PEPPER/);
  });

  it('rejects missing DATABASE_URL and non-positive limits', () => {
    expect(() => validateEnv({ ...required, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ ...required, LIMIT_UPLOAD_MAX_PAGES: '0' })).toThrow(
      /LIMIT_UPLOAD_MAX_PAGES/,
    );
  });

  it('does not define any LLM_* key (LLM secrets belong to ai-engine only)', () => {
    expect(Object.keys(envSchema.shape).filter((key) => key.startsWith('LLM_'))).toEqual([]);
  });

  it('parses booleans, origin lists and the approved phase 2 defaults', () => {
    const env = validateEnv({
      ...required,
      COOKIE_SECURE: 'false',
      WEB_ORIGINS: 'http://a.test, https://b.test',
    });
    expect(env.COOKIE_SECURE).toBe(false);
    expect(env.WEB_ORIGINS).toEqual(['http://a.test', 'https://b.test']);
    expect(validateEnv(required)).toMatchObject({
      COOKIE_SECURE: true,
      TRUST_PROXY_HOPS: 0,
      SESSION_TTL_DAYS: 90,
      SESSION_REFRESH_INTERVAL_HOURS: 24,
      LIMIT_UPLOAD_TEXT_MAX_CHARS: 200_000,
      LIMIT_PROJECTS_PER_SESSION: 100,
      RETENTION_UNATTACHED_UPLOAD_HOURS: 24,
      STORAGE_PROVIDER: 'local',
    });
  });

  it('defaults WEB_ORIGINS to the web dev servers on 3000 and 3100', () => {
    expect(validateEnv(required).WEB_ORIGINS).toEqual([
      'http://localhost:3000',
      'http://localhost:3100',
    ]);
  });

  it('rejects COOKIE_SECURE=false in production', () => {
    expect(() =>
      validateEnv({ ...required, NODE_ENV: 'production', COOKIE_SECURE: 'false' }),
    ).toThrow(/COOKIE_SECURE=false is not allowed/);
    expect(validateEnv({ ...required, NODE_ENV: 'production' }).COOKIE_SECURE).toBe(true);
    expect(
      validateEnv({ ...required, NODE_ENV: 'development', COOKIE_SECURE: 'false' }).COOKIE_SECURE,
    ).toBe(false);
  });
});

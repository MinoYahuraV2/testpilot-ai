import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WEB_ORIGIN } from '../support/session.js';

/**
 * Rate limits with low limits and a trusted proxy (TRUST_PROXY_HOPS=1), so per-IP limits
 * apply and X-Forwarded-For identifies the client. Env is set before the app is imported
 * because ConfigModule reads it at import time.
 */
describe('rate limits (trusted proxy)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    vi.stubEnv('TRUST_PROXY_HOPS', '1');
    vi.stubEnv('RATE_LIMIT_SESSION_CREATE_PER_IP_PER_HOUR', '3');
    const { createTestApp } = await import('../support/app.js');
    ({ app } = await createTestApp());
  });
  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  const createSession = (ip: string, cookie?: string) => {
    const req = request(app.getHttpServer())
      .post('/api/session')
      .set('Origin', WEB_ORIGIN)
      .set('X-Forwarded-For', ip);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  it('limits session creation per client IP, and only creation', async () => {
    let cookie = '';
    for (let i = 0; i < 3; i++) {
      const res = await createSession('198.51.100.1').expect(200);
      cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    }
    const limited = await createSession('198.51.100.1').expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);

    // Another IP is not affected; an existing session can still refresh.
    await createSession('198.51.100.2').expect(200);
    const refreshed = await createSession('198.51.100.1', cookie).expect(200);
    expect(refreshed.body.data.created).toBe(false);
  });
});

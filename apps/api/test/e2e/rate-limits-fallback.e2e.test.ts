import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { as, newSession } from '../support/session.js';

/**
 * Code review M1: with TRUST_PROXY_HOPS=0 the client IP is unknown and per-IP limits are
 * skipped, so link exchange keeps a global fallback limit (here lowered to 3/min).
 */
describe('rate limits without a trusted proxy (global fallback)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    vi.stubEnv('TRUST_PROXY_HOPS', '0');
    vi.stubEnv('RATE_LIMIT_EXCHANGE_GLOBAL_PER_MINUTE', '3');
    vi.stubEnv('RATE_LIMIT_KEY_PREFIX', `fallback-${Date.now()}`);
    const { createTestApp } = await import('../support/app.js');
    ({ app } = await createTestApp());
  });
  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('bounds link exchange across all sessions even when every session is new', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const session = await newSession(app); // fresh session each time: per-session limit never hits
      const res = await as(app, session)
        .post('/api/access-links/exchange')
        .send({ token: 'E'.repeat(43) });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([404, 404, 404, 429, 429]);
  });
});

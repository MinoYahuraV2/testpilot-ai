import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { as, newSession, type TestSession } from '../support/session.js';

/**
 * S7-12: dedicated preview and upload limits at their boundaries (lowered to 3 previews
 * and 2 uploads per session per hour for the test; defaults are 60 and 20).
 */
describe('preview and upload throttling', () => {
  let app: INestApplication;

  beforeAll(async () => {
    vi.stubEnv('RATE_LIMIT_PREVIEWS_PER_SESSION_PER_HOUR', '3');
    vi.stubEnv('RATE_LIMIT_UPLOADS_PER_SESSION_PER_HOUR', '2');
    vi.stubEnv('RATE_LIMIT_KEY_PREFIX', `throttle-${Date.now()}`);
    const { createTestApp } = await import('../support/app.js');
    ({ app } = await createTestApp());
  });
  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  async function project(): Promise<{ session: TestSession; projectId: string }> {
    const session = await newSession(app);
    const res = await as(app, session).post('/api/projects').send({ name: 'P' }).expect(201);
    return { session, projectId: res.body.data.project.id };
  }

  it('allows exactly 3 previews per session, then 429 with Retry-After', async () => {
    const { session, projectId } = await project();
    const url = `/api/projects/${projectId}/requirements/preview`;
    for (let i = 0; i < 3; i++) await as(app, session).post(url).send({ text: '- a' }).expect(200);
    const limited = await as(app, session).post(url).send({ text: '- a' }).expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // Saving is not a preview: still allowed.
    await as(app, session)
      .post(`/api/projects/${projectId}/requirements`)
      .send({ title: 't', sourceType: 'MANUAL', content: '- a', items: [{ content: 'a' }] })
      .expect(201);
    // Another session has its own budget.
    const other = await project();
    await as(app, other.session)
      .post(`/api/projects/${other.projectId}/requirements/preview`)
      .send({ text: '- a' })
      .expect(200);
  });

  it('allows exactly 2 uploads per session; the 3rd is rejected before the file is read or stored', async () => {
    const { session, projectId } = await project();
    const url = `/api/projects/${projectId}/uploads`;
    for (let i = 0; i < 2; i++) {
      await as(app, session).post(url).attach('file', Buffer.from('- a'), 'a.txt').expect(201);
    }
    const limited = await as(app, session)
      .post(url)
      .attach('file', Buffer.from('- b'), 'b.txt')
      .expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(await app.get(PrismaService).uploadedFile.count({ where: { projectId } })).toBe(2);
  });

  it('counts rejected uploads too (no free retries with bad files)', async () => {
    const { session, projectId } = await project();
    const url = `/api/projects/${projectId}/uploads`;
    await as(app, session).post(url).attach('file', Buffer.from('MZ'), 'x.pdf').expect(415);
    await as(app, session).post(url).attach('file', Buffer.from('MZ'), 'x.pdf').expect(415);
    await as(app, session).post(url).attach('file', Buffer.from('- a'), 'a.txt').expect(429);
  });
});

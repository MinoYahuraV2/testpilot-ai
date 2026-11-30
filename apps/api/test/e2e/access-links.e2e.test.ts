import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '../support/app.js';
import { as, newSession } from '../support/session.js';

// Own file: log capture needs the first app created in the file (nestjs-pino keeps the
// root logger in module state).
describe('access links', () => {
  let app: INestApplication;
  let logs: string[];
  const issuedTokens: string[] = [];

  beforeAll(async () => {
    ({ app, logs } = await createTestApp({ captureLogs: true }));
  });
  afterAll(async () => {
    await app?.close();
  });

  it('grants access to a fresh session, and re-issuing revokes the old link and its sessions', async () => {
    const owner = await newSession(app);
    const created = (await as(app, owner).post('/api/projects').send({ name: 'P' }).expect(201))
      .body.data;
    const id = created.project.id;
    const oldToken = created.accessLink.token;
    issuedTokens.push(oldToken);

    // A fresh browser opens the link.
    const friend = await newSession(app);
    await as(app, friend).get(`/api/projects/${id}`).expect(404);
    const exchanged = await as(app, friend)
      .post('/api/access-links/exchange')
      .send({ token: oldToken })
      .expect(200);
    expect(exchanged.body.data).toEqual({ projectId: id });
    await as(app, friend).get(`/api/projects/${id}`).expect(200);
    const status = await as(app, owner).get(`/api/projects/${id}/access-links/current`).expect(200);
    expect(status.body.data.lastUsedAt).not.toBeNull();

    // The owner re-issues: old link dead, friend loses access, owner keeps it.
    const reissued = await as(app, owner).post(`/api/projects/${id}/access-links`).expect(201);
    const newToken = reissued.body.data.token;
    issuedTokens.push(newToken);
    expect(newToken).not.toBe(oldToken);
    await as(app, friend).get(`/api/projects/${id}`).expect(404);
    await as(app, owner).get(`/api/projects/${id}`).expect(200);

    const stranger = await newSession(app);
    const dead = await as(app, stranger)
      .post('/api/access-links/exchange')
      .send({ token: oldToken })
      .expect(404);
    expect(dead.body.error.code).toBe('NOT_FOUND');
    await as(app, stranger)
      .post('/api/access-links/exchange')
      .send({ token: newToken })
      .expect(200);
    await as(app, stranger).get(`/api/projects/${id}`).expect(200);
  });

  it('lets a link user re-issue the link without locking themselves out (same rights)', async () => {
    const owner = await newSession(app);
    const created = (await as(app, owner).post('/api/projects').send({ name: 'P' }).expect(201))
      .body.data;
    const id = created.project.id;
    const recovered = await newSession(app); // the owner on a new browser
    await as(app, recovered)
      .post('/api/access-links/exchange')
      .send({ token: created.accessLink.token })
      .expect(200);
    await as(app, recovered).post(`/api/projects/${id}/access-links`).expect(201);
    await as(app, recovered).get(`/api/projects/${id}`).expect(200);
    await as(app, recovered).patch(`/api/projects/${id}`).send({ name: 'Mine too' }).expect(200);
    await as(app, owner).get(`/api/projects/${id}`).expect(200); // creator keeps access
  });

  it('exchanging twice or as the creator is harmless', async () => {
    const owner = await newSession(app);
    const created = (await as(app, owner).post('/api/projects').send({ name: 'P' }).expect(201))
      .body.data;
    for (let i = 0; i < 2; i++) {
      await as(app, owner)
        .post('/api/access-links/exchange')
        .send({ token: created.accessLink.token })
        .expect(200);
    }
    const list = await as(app, owner).get('/api/projects').expect(200);
    expect(list.body.data).toHaveLength(1);
  });

  it('rejects malformed tokens (400) and unknown tokens (404) identically to revoked ones', async () => {
    const session = await newSession(app);
    await as(app, session).post('/api/access-links/exchange').send({ token: 'short' }).expect(400);
    const unknown = await as(app, session)
      .post('/api/access-links/exchange')
      .send({ token: 'B'.repeat(43) })
      .expect(404);
    expect(unknown.body.error.message).toBe('This link is invalid or has been replaced');
  });

  it('limits exchange attempts per session (5 per minute)', async () => {
    const session = await newSession(app);
    for (let i = 0; i < 5; i++) {
      await as(app, session)
        .post('/api/access-links/exchange')
        .send({ token: 'C'.repeat(43) })
        .expect(404);
    }
    const limited = await as(app, session)
      .post('/api/access-links/exchange')
      .send({ token: 'C'.repeat(43) })
      .expect(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });

  it('never writes access link tokens to the logs (AC3)', () => {
    expect(issuedTokens.length).toBeGreaterThan(0);
    const all = logs.join('');
    expect(all).toContain('/api/access-links/exchange');
    for (const token of issuedTokens) expect(all).not.toContain(token);
  });

  it('requires a session to exchange', async () => {
    await request(app.getHttpServer())
      .post('/api/access-links/exchange')
      .send({ token: 'D'.repeat(43) })
      .expect(401);
  });
});

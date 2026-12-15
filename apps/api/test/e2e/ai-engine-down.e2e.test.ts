import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { as, newSession } from '../support/session.js';

/** The API degrades to 503 AI_ENGINE_UNAVAILABLE (with a timeout) when the engine is down. */
describe('AI engine unavailable', () => {
  let app: INestApplication;

  beforeAll(async () => {
    vi.stubEnv('AI_ENGINE_URL', 'http://127.0.0.1:9'); // discard port: connection refused
    vi.stubEnv('AI_ENGINE_EXTRACT_TIMEOUT_MS', '2000');
    const { createTestApp } = await import('../support/app.js');
    ({ app } = await createTestApp());
  });
  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('returns 503 for preview and upload, and stores no file', async () => {
    const session = await newSession(app);
    const projectId = (await as(app, session).post('/api/projects').send({ name: 'P' }).expect(201))
      .body.data.project.id;
    const preview = await as(app, session)
      .post(`/api/projects/${projectId}/requirements/preview`)
      .send({ text: '- a' })
      .expect(503);
    expect(preview.body.error).toMatchObject({
      code: 'AI_ENGINE_UNAVAILABLE',
      message: 'Text processing is temporarily unavailable',
    });
    await as(app, session)
      .post(`/api/projects/${projectId}/uploads`)
      .attach('file', Buffer.from('- a'), 'a.txt')
      .expect(503);
    const list = await as(app, session).get(`/api/projects/${projectId}/requirements`).expect(200);
    expect(list.body.data).toEqual([]);
  });

  it('title-only edits and deletes still work (S7-05)', async () => {
    const session = await newSession(app);
    const projectId = (await as(app, session).post('/api/projects').send({ name: 'P' }).expect(201))
      .body.data.project.id;
    // The engine is down, so create the requirement directly.
    const prisma = app.get(PrismaService);
    const requirement = await prisma.requirement.create({
      data: {
        projectId,
        title: 'Old title',
        content: '- a',
        contentHash: 'a'.repeat(64),
        sourceType: 'MANUAL',
        items: { create: [{ projectId, code: 'REQ-001', content: 'a', orderIndex: 0 }] },
      },
    });
    const res = await as(app, session)
      .patch(`/api/requirements/${requirement.id}`)
      .send({ title: 'New title' })
      .expect(200);
    expect(res.body.data).toMatchObject({ title: 'New title', content: '- a', itemCount: 1 });
    // Text edits need the engine.
    await as(app, session)
      .patch(`/api/requirements/${requirement.id}`)
      .send({ content: 'x' })
      .expect(503);
    await as(app, session).delete(`/api/requirements/${requirement.id}`).expect(204);
  });
});

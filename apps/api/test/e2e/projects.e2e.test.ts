import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { hashToken } from '../../src/session/token.js';
import { createTestApp } from '../support/app.js';
import { as, newSession, type TestSession } from '../support/session.js';

describe('projects', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    await app?.close();
  });

  const createProject = async (session: TestSession, body: object = { name: 'Shop' }) =>
    (await as(app, session).post('/api/projects').send(body).expect(201)).body.data;

  it('creates a project, returns the access link once, and lists it for its session only', async () => {
    const owner = await newSession(app);
    const other = await newSession(app);
    const created = await createProject(owner, {
      name: '  ร้านค้าออนไลน์  ',
      description: 'Thai shop',
      outputLanguage: 'TH',
    });
    expect(created.project).toMatchObject({
      name: 'ร้านค้าออนไลน์',
      description: 'Thai shop',
      outputLanguage: 'TH',
      requirementCount: 0,
      testCaseCounts: { total: 0, draft: 0, approved: 0, rejected: 0 },
    });
    expect(created.accessLink.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const mine = await as(app, owner).get('/api/projects').expect(200);
    expect(mine.body.data.map((p: { id: string }) => p.id)).toEqual([created.project.id]);
    expect(mine.body.meta).toEqual({ total: 1 });
    const theirs = await as(app, other).get('/api/projects').expect(200);
    expect(theirs.body.data).toEqual([]);

    // The raw token is not stored and not returned again.
    const tokenRows = await prisma.projectAccessToken.findMany({
      where: { projectId: created.project.id },
    });
    expect(JSON.stringify(tokenRows)).not.toContain(created.accessLink.token);
    const again = await as(app, owner).get(`/api/projects/${created.project.id}`).expect(200);
    expect(JSON.stringify(again.body)).not.toContain(created.accessLink.token);
  });

  it('defaults output language to EN and validates input', async () => {
    const session = await newSession(app);
    expect((await createProject(session, { name: 'A' })).project.outputLanguage).toBe('EN');
    const bad = await as(app, session)
      .post('/api/projects')
      .send({ name: '   ', outputLanguage: 'FR' })
      .expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    expect(bad.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'name',
      'outputLanguage',
    ]);
  });

  it('updates and deletes a project', async () => {
    const session = await newSession(app);
    const { project } = await createProject(session);
    const updated = await as(app, session)
      .patch(`/api/projects/${project.id}`)
      .send({ name: 'Renamed', description: '', outputLanguage: 'TH' })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      name: 'Renamed',
      description: null,
      outputLanguage: 'TH',
    });
    await as(app, session).patch(`/api/projects/${project.id}`).send({}).expect(400);

    await as(app, session).delete(`/api/projects/${project.id}`).expect(204);
    await as(app, session).get(`/api/projects/${project.id}`).expect(404);
    expect(await prisma.project.count({ where: { id: project.id } })).toBe(0);
  });

  it('orders the dashboard by most recently opened', async () => {
    const session = await newSession(app);
    const a = (await createProject(session, { name: 'A' })).project;
    const b = (await createProject(session, { name: 'B' })).project;
    await as(app, session).get(`/api/projects/${a.id}`).expect(200);
    const list = await as(app, session).get('/api/projects').expect(200);
    expect(list.body.data.map((p: { id: string }) => p.id)).toEqual([a.id, b.id]);
  });

  it('counts live test cases per status', async () => {
    const session = await newSession(app);
    const { project } = await createProject(session);
    const generation = await prisma.generation.create({
      data: {
        projectId: project.id,
        outputLanguage: 'EN',
        provider: 't',
        modelName: 'm',
        promptVersion: 'p',
        rulesVersion: 'r',
        requirementSnapshot: 's',
        requirementHash: 'h'.repeat(64),
      },
    });
    const base = {
      projectId: project.id,
      generationId: generation.id,
      title: 't',
      testType: 'POSITIVE' as const,
      priority: 'HIGH' as const,
      expectedResult: 'r',
    };
    await prisma.testCase.createMany({
      data: [
        { ...base, testCaseCode: 'TC-0001' },
        { ...base, testCaseCode: 'TC-0002', status: 'APPROVED', approvedAt: new Date() },
        { ...base, testCaseCode: 'TC-0003', status: 'REJECTED' },
        { ...base, testCaseCode: 'TC-0004', deletedAt: new Date(), deletionReason: 'USER_DELETED' },
      ],
    });
    const res = await as(app, session).get(`/api/projects/${project.id}`).expect(200);
    expect(res.body.data.testCaseCounts).toEqual({ total: 3, draft: 1, approved: 1, rejected: 1 });
  });

  it('enforces the per-session project limit (LIMIT_PROJECTS_PER_SESSION) race-free', async () => {
    const session = await newSession(app);
    const pepper = app.get(ConfigService).get('TOKEN_PEPPER');
    const row = await prisma.anonymousSession.findUniqueOrThrow({
      where: { tokenHash: hashToken(session.token, pepper) },
    });
    // Pre-fill 98 created projects directly, then race 5 creates for the last 2 slots.
    for (let i = 0; i < 98; i++) {
      await prisma.project.create({
        data: {
          name: `p${i}`,
          sessionAccess: { create: { sessionId: row.id, grantedVia: 'CREATOR' } },
        },
      });
    }
    const results = await Promise.all(
      Array.from({ length: 5 }, () => as(app, session).post('/api/projects').send({ name: 'x' })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    const rejected = results.filter((r) => r.status === 409);
    expect(rejected).toHaveLength(3);
    expect(rejected[0]!.body.error.code).toBe('PROJECT_LIMIT_REACHED');
  });

  it('returns 400 INVALID_ID for malformed ids and 404 for unknown ids', async () => {
    const session = await newSession(app);
    expect((await as(app, session).get('/api/projects/123').expect(400)).body.error.code).toBe(
      'INVALID_ID',
    );
    expect(
      (await as(app, session).get(`/api/projects/${randomUUID()}`).expect(404)).body.error.code,
    ).toBe('NOT_FOUND');
  });
});

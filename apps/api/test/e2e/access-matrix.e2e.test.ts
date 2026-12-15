import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '../support/app.js';
import { as, newSession, type TestSession, WEB_ORIGIN } from '../support/session.js';

/**
 * AC2: for every project-scoped endpoint, another session gets exactly the same 404 as
 * for an id that does not exist; no session gets 401; a malformed id gets 400.
 * New endpoints must be added to ENDPOINTS.
 */

interface Ids {
  projectId: string;
  requirementId: string;
}

interface Endpoint {
  method: 'get' | 'post' | 'patch' | 'delete';
  path: (ids: Ids) => string;
  /** Which id the malformed-id check replaces. */
  param: keyof Ids;
  body?: object;
  file?: boolean;
}

const requirementBody = {
  title: 'x',
  sourceType: 'MANUAL',
  content: '- x',
  items: [{ content: 'x' }],
};

const ENDPOINTS: Endpoint[] = [
  { method: 'get', param: 'projectId', path: (i) => `/api/projects/${i.projectId}` },
  {
    method: 'patch',
    param: 'projectId',
    path: (i) => `/api/projects/${i.projectId}`,
    body: { name: 'x' },
  },
  { method: 'delete', param: 'projectId', path: (i) => `/api/projects/${i.projectId}` },
  {
    method: 'get',
    param: 'projectId',
    path: (i) => `/api/projects/${i.projectId}/access-links/current`,
  },
  { method: 'post', param: 'projectId', path: (i) => `/api/projects/${i.projectId}/access-links` },
  { method: 'get', param: 'projectId', path: (i) => `/api/projects/${i.projectId}/requirements` },
  {
    method: 'post',
    param: 'projectId',
    path: (i) => `/api/projects/${i.projectId}/requirements`,
    body: requirementBody,
  },
  {
    method: 'post',
    param: 'projectId',
    path: (i) => `/api/projects/${i.projectId}/requirements/preview`,
    body: { text: '- x' },
  },
  {
    method: 'post',
    param: 'projectId',
    path: (i) => `/api/projects/${i.projectId}/uploads`,
    file: true,
  },
  { method: 'get', param: 'requirementId', path: (i) => `/api/requirements/${i.requirementId}` },
  {
    method: 'patch',
    param: 'requirementId',
    path: (i) => `/api/requirements/${i.requirementId}`,
    body: { title: 'hacked' },
  },
  { method: 'delete', param: 'requirementId', path: (i) => `/api/requirements/${i.requirementId}` },
];

describe('cross-session access matrix (AC2)', () => {
  let app: INestApplication;
  let owner: TestSession;
  let intruder: TestSession;
  let ids: Ids;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    owner = await newSession(app);
    intruder = await newSession(app);
    const created = await as(app, owner).post('/api/projects').send({ name: 'Secret' }).expect(201);
    const projectId = created.body.data.project.id;
    const requirement = await as(app, owner)
      .post(`/api/projects/${projectId}/requirements`)
      .send({ ...requirementBody, title: 'Secret requirement' })
      .expect(201);
    ids = { projectId, requirementId: requirement.body.data.id };
  });
  afterAll(async () => {
    await app?.close();
  });

  const send = (session: TestSession | null, endpoint: Endpoint, target: Ids) => {
    const url = endpoint.path(target);
    let req = session
      ? as(app, session)[endpoint.method](url)
      : request(app.getHttpServer())[endpoint.method](url).set('Origin', WEB_ORIGIN);
    if (endpoint.file) req = req.attach('file', Buffer.from('- x'), 'x.txt');
    return endpoint.body ? req.send(endpoint.body) : req;
  };
  const withoutRequestId = (body: { error: Record<string, unknown> }) => {
    const { requestId: _ignored, ...rest } = body.error;
    return rest;
  };

  it.each(
    ENDPOINTS.map((e) => [
      `${e.method.toUpperCase()} ${e.path({ projectId: ':id', requirementId: ':id' })}`,
      e,
    ]),
  )('%s', async (_name, endpoint) => {
    const e = endpoint as Endpoint;
    const foreign = await send(intruder, e, ids);
    const missing = await send(intruder, e, {
      projectId: randomUUID(),
      requirementId: randomUUID(),
    });
    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(withoutRequestId(foreign.body)).toEqual(withoutRequestId(missing.body));

    expect((await send(null, e, ids)).status).toBe(401);
    const malformed = await send(intruder, e, { ...ids, [e.param]: 'nope' });
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('INVALID_ID');
  });

  it('left the project and requirement untouched', async () => {
    const project = await as(app, owner).get(`/api/projects/${ids.projectId}`).expect(200);
    expect(project.body.data).toMatchObject({ name: 'Secret', requirementCount: 1 });
    const requirement = await as(app, owner)
      .get(`/api/requirements/${ids.requirementId}`)
      .expect(200);
    expect(requirement.body.data.title).toBe('Secret requirement');
  });
});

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

interface Fixture {
  projectId: string;
}

interface Endpoint {
  method: 'get' | 'post' | 'patch' | 'delete';
  path: (ids: { projectId: string }) => string;
  body?: object;
}

const ENDPOINTS: Endpoint[] = [
  { method: 'get', path: ({ projectId }) => `/api/projects/${projectId}` },
  { method: 'patch', path: ({ projectId }) => `/api/projects/${projectId}`, body: { name: 'x' } },
  { method: 'delete', path: ({ projectId }) => `/api/projects/${projectId}` },
  { method: 'get', path: ({ projectId }) => `/api/projects/${projectId}/access-links/current` },
  { method: 'post', path: ({ projectId }) => `/api/projects/${projectId}/access-links` },
];

describe('cross-session access matrix (AC2)', () => {
  let app: INestApplication;
  let owner: TestSession;
  let intruder: TestSession;
  let fixture: Fixture;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    owner = await newSession(app);
    intruder = await newSession(app);
    const created = await as(app, owner).post('/api/projects').send({ name: 'Secret' }).expect(201);
    fixture = { projectId: created.body.data.project.id };
  });
  afterAll(async () => {
    await app?.close();
  });

  const send = (session: TestSession | null, endpoint: Endpoint, ids: { projectId: string }) => {
    const url = endpoint.path(ids);
    const req = session
      ? as(app, session)[endpoint.method](url)
      : request(app.getHttpServer())[endpoint.method](url).set('Origin', WEB_ORIGIN);
    return endpoint.body ? req.send(endpoint.body) : req;
  };
  const withoutRequestId = (body: { error: Record<string, unknown> }) => {
    const { requestId: _ignored, ...rest } = body.error;
    return rest;
  };

  it.each(ENDPOINTS.map((e) => [`${e.method.toUpperCase()} ${e.path({ projectId: ':id' })}`, e]))(
    '%s',
    async (_name, endpoint) => {
      const foreign = await send(intruder, endpoint as Endpoint, fixture);
      const missing = await send(intruder, endpoint as Endpoint, { projectId: randomUUID() });
      expect(foreign.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(withoutRequestId(foreign.body)).toEqual(withoutRequestId(missing.body));

      expect((await send(null, endpoint as Endpoint, fixture)).status).toBe(401);
      expect((await send(intruder, endpoint as Endpoint, { projectId: 'nope' })).status).toBe(400);
    },
  );

  it('left the project untouched', async () => {
    const res = await as(app, owner).get(`/api/projects/${fixture.projectId}`).expect(200);
    expect(res.body.data.name).toBe('Secret');
  });
});

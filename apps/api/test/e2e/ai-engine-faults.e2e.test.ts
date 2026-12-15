import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { as, newSession, type TestSession } from '../support/session.js';

/**
 * S7-04: a misbehaving AI engine (bad JSON, wrong shapes, cut-off bodies, HTML errors)
 * gives 503 AI_ENGINE_UNAVAILABLE, never a generic 500. A fake engine plays each fault.
 */
type Fault = (res: import('node:http').ServerResponse) => void;

const json =
  (status: number, body: string): Fault =>
  (res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body);
  };

const FAULTS: Record<string, Fault> = {
  'non-JSON 200': json(200, '<html>oops</html>'),
  'empty 200': json(200, ''),
  'wrong shape': json(200, JSON.stringify({ text: 1, items: 'no' })),
  'item with a bad page': json(
    200,
    JSON.stringify({ text: 'a', items: [{ content: 'a', heading: null, source_page: 0 }] }),
  ),
  'HTML 502': (res) => {
    res.writeHead(502, { 'content-type': 'text/html' });
    res.end('<h1>Bad gateway</h1>');
  },
  'unknown error code': json(
    422,
    JSON.stringify({ error: { code: 'SOMETHING_NEW', message: 'x' } }),
  ),
  'cut-off body': (res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' });
    res.write('{"text": "partial');
    res.destroy();
  },
};

describe('AI engine faults (S7-04)', () => {
  let app: INestApplication;
  let engine: Server;
  let fault: Fault = FAULTS['wrong shape']!;
  let normalizeCount = 0;
  let session: TestSession;
  let projectId: string;

  beforeAll(async () => {
    engine = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        if (req.url?.startsWith('/normalize') && normalizeCount > 0) {
          // Wrong number of results for /normalize.
          json(200, JSON.stringify({ texts: Array(normalizeCount).fill('x') }))(res);
          return;
        }
        fault(res);
      });
    });
    await new Promise<void>((resolve) => engine.listen(0, '127.0.0.1', resolve));
    vi.stubEnv('AI_ENGINE_URL', `http://127.0.0.1:${(engine.address() as AddressInfo).port}`);
    vi.stubEnv('AI_ENGINE_EXTRACT_TIMEOUT_MS', '3000');
    const { createTestApp } = await import('../support/app.js');
    ({ app } = await createTestApp());
    session = await newSession(app);
    projectId = (await as(app, session).post('/api/projects').send({ name: 'P' }).expect(201)).body
      .data.project.id;
  });
  afterAll(async () => {
    await app?.close();
    await new Promise((resolve) => engine.close(resolve));
    vi.unstubAllEnvs();
  });

  it.each(Object.keys(FAULTS))('%s -> 503 on preview, upload and save', async (name) => {
    fault = FAULTS[name]!;
    normalizeCount = 0;
    const preview = await as(app, session)
      .post(`/api/projects/${projectId}/requirements/preview`)
      .send({ text: '- a' });
    expect(preview.status).toBe(503);
    expect(preview.body.error.code).toBe('AI_ENGINE_UNAVAILABLE');
    const upload = await as(app, session)
      .post(`/api/projects/${projectId}/uploads`)
      .attach('file', Buffer.from('- a'), 'a.txt');
    expect(upload.status).toBe(503);
    const save = await as(app, session)
      .post(`/api/projects/${projectId}/requirements`)
      .send({ title: 't', sourceType: 'MANUAL', content: '- a', items: [{ content: 'a' }] });
    expect(save.status).toBe(503);
  });

  it('a /normalize answer with the wrong number of texts -> 503', async () => {
    normalizeCount = 1; // request sends 3 texts (content + item content + heading)
    const res = await as(app, session)
      .post(`/api/projects/${projectId}/requirements`)
      .send({ title: 't', sourceType: 'MANUAL', content: '- a', items: [{ content: 'a' }] });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_ENGINE_UNAVAILABLE');
    normalizeCount = 0;
  });
});

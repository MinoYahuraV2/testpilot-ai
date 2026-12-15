import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '../support/app.js';

/** AC13: every endpoint is documented with a success schema and its error responses. */
describe('OpenAPI document', () => {
  let app: INestApplication;
  let doc: { paths: Record<string, Record<string, { responses: Record<string, unknown> }>> };

  beforeAll(async () => {
    ({ app } = await createTestApp());
    doc = (await request(app.getHttpServer()).get('/api/docs-json').expect(200)).body;
  });
  afterAll(async () => {
    await app?.close();
  });

  const operations = () =>
    Object.entries(doc.paths).flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, op]) => ({
        id: `${method.toUpperCase()} ${path}`,
        op,
      })),
    );

  it('lists every Phase 2 endpoint', () => {
    const ids = operations().map((o) => o.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'GET /api/health',
        'GET /api/limits',
        'POST /api/session',
        'GET /api/projects',
        'POST /api/projects',
        'GET /api/projects/{id}',
        'PATCH /api/projects/{id}',
        'DELETE /api/projects/{id}',
        'GET /api/projects/{id}/access-links/current',
        'POST /api/projects/{id}/access-links',
        'POST /api/access-links/exchange',
        'GET /api/projects/{id}/requirements',
        'POST /api/projects/{id}/requirements',
        'POST /api/projects/{id}/requirements/preview',
        'POST /api/projects/{id}/uploads',
        'GET /api/requirements/{id}',
        'PATCH /api/requirements/{id}',
        'DELETE /api/requirements/{id}',
      ]),
    );
  });

  it('documents a success response and, except public meta routes, error responses', () => {
    for (const { id, op } of operations()) {
      const codes = Object.keys(op.responses);
      expect(
        codes.some((c) => c.startsWith('2')),
        `${id} success`,
      ).toBe(true);
      if (!['GET /api/health', 'GET /api/limits'].includes(id)) {
        expect(
          codes.some((c) => c.startsWith('4')),
          `${id} errors`,
        ).toBe(true);
      }
    }
  });

  it('documents 429 on every rate-limited operation (all except the health check, S7-11)', () => {
    const missing = operations()
      .filter(({ id }) => id !== 'GET /api/health')
      .filter(({ op }) => !Object.keys(op.responses).includes('429'))
      .map(({ id }) => id);
    expect(missing).toEqual([]);
    const health = operations().find((o) => o.id === 'GET /api/health')!;
    expect(Object.keys(health.op.responses)).not.toContain('429');
  });

  it('documents request bodies for the write endpoints', () => {
    const body = (id: string) =>
      operations().find((o) => o.id === id)?.op as { requestBody?: unknown };
    for (const id of [
      'POST /api/projects',
      'PATCH /api/projects/{id}',
      'POST /api/access-links/exchange',
      'POST /api/projects/{id}/requirements',
      'POST /api/projects/{id}/requirements/preview',
      'POST /api/projects/{id}/uploads',
      'PATCH /api/requirements/{id}',
    ]) {
      expect(body(id)?.requestBody, id).toBeDefined();
    }
  });
});

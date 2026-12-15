import { Body, Controller, Get, Module, Param, Post } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { z } from 'zod';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../../src/common/app-error.js';
import { UuidPipe } from '../../src/common/validation.js';
import { RateLimit } from '../../src/rate-limit/rate-limit.guard.js';
import { Public } from '../../src/session/session.guards.js';
import { createTestApp } from '../support/app.js';

/** Envelope, error filter, validation and logging, via a probe controller on the real app. */

const SECRET = 'requirement text that must never be logged';
const bodySchema = z.object({ name: z.string().min(1).max(5), count: z.number().int() });

const RUN = Math.random().toString(36).slice(2);

@Controller('probe')
@Public()
class ProbeController {
  @Get('limited')
  @RateLimit({
    name: `probe-global-${RUN}`,
    limit: 'RATE_LIMIT_EXCHANGE_PER_SESSION_PER_MINUTE',
    windowMs: 60_000,
    by: 'global',
  })
  limited() {
    return 'ok';
  }

  @Get('ip-limited')
  @RateLimit({
    name: `probe-ip-${RUN}`,
    limit: 'RATE_LIMIT_EXCHANGE_PER_SESSION_PER_MINUTE',
    windowMs: 60_000,
    by: 'ip',
  })
  ipLimited() {
    return 'ok';
  }

  @Get('ok')
  ok() {
    return { hello: 'world' };
  }

  @Post('validate')
  validate(@Body({ schema: bodySchema }) body: z.infer<typeof bodySchema>) {
    return body;
  }

  @Get('item/:id')
  item(@Param('id', UuidPipe) id: string) {
    return { id };
  }

  @Get('app-error')
  appError() {
    throw new AppError(409, 'REQUIREMENT_LOCKED', 'Locked', { reason: 'x' });
  }

  @Get('crash')
  crash() {
    // A parser-style message quoting user input (code review M2).
    throw new TypeError(`Unexpected token in "${SECRET}"`);
  }

  @Post('echo')
  echo(@Body() body: unknown) {
    return { received: typeof body };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('API foundation', () => {
  let app: INestApplication;
  let logs: string[];

  beforeAll(async () => {
    ({ app, logs } = await createTestApp({ captureLogs: true, imports: [ProbeModule] }));
  });
  afterAll(async () => {
    await app?.close();
  });

  it('wraps results in { data }', async () => {
    const res = await request(app.getHttpServer()).get('/api/probe/ok').expect(200);
    expect(res.body).toEqual({ data: { hello: 'world' } });
  });

  it('reports schema violations as VALIDATION_FAILED with field details', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/probe/validate')
      .send({ name: 'toolong', count: 1.5 })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'count',
      'name',
    ]);
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('strips unknown fields', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/probe/validate')
      .send({ name: 'ab', count: 2, admin: true })
      .expect(201);
    expect(res.body.data).toEqual({ name: 'ab', count: 2 });
  });

  it('returns 400 INVALID_ID for malformed ids', async () => {
    const res = await request(app.getHttpServer()).get('/api/probe/item/not-a-uuid').expect(400);
    expect(res.body.error.code).toBe('INVALID_ID');
  });

  it('maps AppError to its status, code and details', async () => {
    const res = await request(app.getHttpServer()).get('/api/probe/app-error').expect(409);
    expect(res.body.error).toMatchObject({
      code: 'REQUIREMENT_LOCKED',
      message: 'Locked',
      details: { reason: 'x' },
    });
  });

  it('hides unexpected errors behind INTERNAL_ERROR', async () => {
    const res = await request(app.getHttpServer()).get('/api/probe/crash').expect(500);
    expect(res.body.error).toMatchObject({
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
  });

  it('uses the error envelope for unknown routes', async () => {
    const res = await request(app.getHttpServer()).get('/api/does-not-exist').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('accepts JSON bodies above the Express default (100 kB)', async () => {
    await request(app.getHttpServer())
      .post('/api/probe/echo')
      .send({ text: 'ก'.repeat(200_000) })
      .expect(201);
  });

  it('rate limits with 429 RATE_LIMITED and Retry-After once the limit (5) is used up', async () => {
    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer()).get('/api/probe/limited').expect(200);
    }
    const res = await request(app.getHttpServer()).get('/api/probe/limited').expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('skips per-IP limits when no trusted proxy is configured (TRUST_PROXY_HOPS=0)', async () => {
    for (let i = 0; i < 7; i++) {
      await request(app.getHttpServer())
        .get('/api/probe/ip-limited')
        .set('X-Forwarded-For', '203.0.113.7')
        .expect(200);
    }
  });

  it('logs unexpected errors as type + stack frames only, never their message (M2)', async () => {
    await request(app.getHttpServer()).get('/api/probe/crash').expect(500);
    const all = logs.join('');
    expect(all).toContain('Unhandled TypeError');
    expect(all).toMatch(/at .*foundation\.e2e\.test\.ts:\d+:\d+/);
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain('Unexpected token');
  });

  it('never logs request bodies, query strings, cookies or headers', async () => {
    await request(app.getHttpServer())
      .post(`/api/probe/echo?token=${encodeURIComponent(SECRET)}`)
      .set('Cookie', `tp_session=${encodeURIComponent(SECRET)}`)
      .set('X-Custom', SECRET)
      .send({ content: SECRET })
      .expect(201);
    const all = logs.join('');
    expect(all).toContain('/api/probe/echo');
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain(encodeURIComponent(SECRET));
  });
});

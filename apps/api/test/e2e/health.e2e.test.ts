import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { WorkerModule } from '../../src/queue/worker.module.js';
import { RedisService } from '../../src/redis/redis.module.js';

/** Requires the infra from `docker compose up -d --wait` (or CI service containers). */

async function createApp(
  overrides?: (builder: ReturnType<typeof Test.createTestingModule>) => void,
) {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  overrides?.(builder);
  const app = (await builder.compile()).createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

describe('GET /api/health', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('returns 200 when database and redis are up', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(res.body).toMatchObject({
      status: 'ok',
      checks: { database: 'up', redis: 'up' },
    });
    expect(typeof res.body.timestamp).toBe('string');
  });

  it('sets security headers (helmet)', async () => {
    const res = await request(app.getHttpServer()).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('serves the OpenAPI document listing the health route', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(Object.keys(res.body.paths)).toContain('/api/health');
  });

  it('does not serve routes outside the /api prefix', async () => {
    await request(app.getHttpServer()).get('/health').expect(404);
  });
});

describe('GET /api/health with Redis down', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createApp((builder) =>
      builder
        .overrideProvider(RedisService)
        .useValue({ ping: async () => false, onModuleDestroy: async () => undefined }),
    );
  });
  afterAll(async () => {
    await app?.close();
  });

  it('returns 503 with a degraded status', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(503);
    expect(res.body).toMatchObject({
      status: 'degraded',
      checks: { database: 'up', redis: 'down' },
    });
  });
});

describe('worker process', () => {
  it('boots with @nestjs/bullmq on NestJS 12 and shuts down cleanly', async () => {
    const ctx = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    await ctx.init();
    await ctx.close();
  });
});

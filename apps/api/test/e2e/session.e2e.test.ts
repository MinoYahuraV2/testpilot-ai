import { Controller, Get, Module, Post, Req } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../../src/config/env.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { hashToken } from '../../src/session/token.js';
import { createTestApp } from '../support/app.js';
import { as, newSession, sessionCookieFrom, WEB_ORIGIN } from '../support/session.js';

@Controller('probe-session')
class SessionProbeController {
  @Get('whoami')
  whoami(@Req() req: Request) {
    return { sessionId: req.tpSession?.id };
  }

  @Post('mutate')
  mutate() {
    return 'ok';
  }
}

@Module({ controllers: [SessionProbeController] })
class SessionProbeModule {}

const DAY = 86_400_000;

describe('anonymous sessions', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let config: ConfigService<Env, true>;

  beforeAll(async () => {
    ({ app } = await createTestApp({ imports: [SessionProbeModule] }));
    prisma = app.get(PrismaService);
    config = app.get(ConfigService);
  });
  afterAll(async () => {
    await app?.close();
  });

  it('POST /api/session creates a session cookie with the required flags', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/session')
      .set('Origin', WEB_ORIGIN)
      .expect(200);
    expect(res.body.data.created).toBe(true);
    const raw = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('tp_session='),
    )!;
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Lax/i);
    expect(raw).toMatch(/Path=\//);
    expect(raw).toMatch(/Max-Age=7776000/);
    expect(/;\s*Secure/i.test(raw)).toBe(config.get('COOKIE_SECURE', { infer: true }));
    const expires = new Date(res.body.data.expiresAt).getTime();
    expect(Math.abs(expires - (Date.now() + 90 * DAY))).toBeLessThan(60_000);
  });

  it('stores only the HMAC of the token, never the token itself', async () => {
    const session = await newSession(app);
    const pepper = config.get('TOKEN_PEPPER', { infer: true });
    const row = await prisma.anonymousSession.findUnique({
      where: { tokenHash: hashToken(session.token, pepper) },
    });
    expect(row).not.toBeNull();
    const matches = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM anonymous_sessions WHERE position(${session.token} in row_to_json(anonymous_sessions)::text) > 0`;
    expect(Number(matches[0]!.n)).toBe(0);
  });

  it('reuses an existing session instead of creating another', async () => {
    const session = await newSession(app);
    const res = await as(app, session).post('/api/session').expect(200);
    expect(res.body.data.created).toBe(false);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('returns 401 SESSION_REQUIRED without a valid session', async () => {
    const none = await request(app.getHttpServer()).get('/api/probe-session/whoami').expect(401);
    expect(none.body.error.code).toBe('SESSION_REQUIRED');
    await request(app.getHttpServer())
      .get('/api/probe-session/whoami')
      .set('Cookie', `tp_session=${'A'.repeat(43)}`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/probe-session/whoami')
      .set('Cookie', 'tp_session=garbage')
      .expect(401);
  });

  it('rejects expired and revoked sessions; POST /api/session then issues a new one', async () => {
    const pepper = config.get('TOKEN_PEPPER', { infer: true });
    for (const data of [{ expiresAt: new Date(Date.now() - 1000) }, { revokedAt: new Date() }]) {
      const session = await newSession(app);
      await prisma.anonymousSession.update({
        where: { tokenHash: hashToken(session.token, pepper) },
        data,
      });
      await as(app, session).get('/api/probe-session/whoami').expect(401);
      const res = await as(app, session).post('/api/session').expect(200);
      expect(res.body.data.created).toBe(true);
      expect(sessionCookieFrom(res.headers['set-cookie']).token).not.toBe(session.token);
    }
  });

  it('slides the expiry at most once per refresh interval (24 h)', async () => {
    const pepper = config.get('TOKEN_PEPPER', { infer: true });
    const session = await newSession(app);
    const where = { tokenHash: hashToken(session.token, pepper) };

    // Refreshed 1 hour ago: no change, no cookie.
    const recent = new Date(Date.now() + 90 * DAY - 3_600_000);
    await prisma.anonymousSession.update({ where, data: { expiresAt: recent } });
    const first = await as(app, session).get('/api/probe-session/whoami').expect(200);
    expect(first.headers['set-cookie']).toBeUndefined();
    expect((await prisma.anonymousSession.findUniqueOrThrow({ where })).expiresAt).toEqual(recent);

    // Refreshed 25 hours ago: expiry moves to now + 90 days and the cookie is re-sent.
    await prisma.anonymousSession.update({
      where,
      data: { expiresAt: new Date(Date.now() + 90 * DAY - 25 * 3_600_000) },
    });
    const second = await as(app, session).get('/api/probe-session/whoami').expect(200);
    expect(sessionCookieFrom(second.headers['set-cookie']).token).toBe(session.token);
    const moved = (await prisma.anonymousSession.findUniqueOrThrow({ where })).expiresAt!;
    expect(Math.abs(moved.getTime() - (Date.now() + 90 * DAY))).toBeLessThan(60_000);
  });

  it('updates last_seen_at at most once per touch interval (60 min)', async () => {
    const pepper = config.get('TOKEN_PEPPER', { infer: true });
    const session = await newSession(app);
    const where = { tokenHash: hashToken(session.token, pepper) };

    const tenMinutesAgo = new Date(Date.now() - 10 * 60_000);
    await prisma.anonymousSession.update({ where, data: { lastSeenAt: tenMinutesAgo } });
    await as(app, session).get('/api/probe-session/whoami').expect(200);
    expect((await prisma.anonymousSession.findUniqueOrThrow({ where })).lastSeenAt).toEqual(
      tenMinutesAgo,
    );

    await prisma.anonymousSession.update({
      where,
      data: { lastSeenAt: new Date(Date.now() - 2 * 3_600_000) },
    });
    await as(app, session).get('/api/probe-session/whoami').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 200)); // fire-and-forget write
    const seen = (await prisma.anonymousSession.findUniqueOrThrow({ where })).lastSeenAt;
    expect(Date.now() - seen.getTime()).toBeLessThan(10_000);
  });

  it('rejects state-changing requests from other origins (403 ORIGIN_NOT_ALLOWED)', async () => {
    const session = await newSession(app);
    const res = await request(app.getHttpServer())
      .post('/api/probe-session/mutate')
      .set('Cookie', session.cookie)
      .set('Origin', 'https://evil.example')
      .expect(403);
    expect(res.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
    await as(app, session).post('/api/probe-session/mutate').expect(201);
    await request(app.getHttpServer())
      .post('/api/probe-session/mutate')
      .set('Cookie', session.cookie)
      .expect(201); // no Origin header: not a cross-site browser request
  });
});

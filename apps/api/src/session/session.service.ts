import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import type { SessionContext } from '../common/request-context.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RATE_LIMITS, RateLimitService } from '../rate-limit/rate-limit.guard.js';
import { generateToken, hashToken, readCookie } from './token.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Anonymous sessions (ADR-0008, ADR-0014, ADR-0017).
 * - Created only by POST /api/session.
 * - Sliding expiry: expires_at moves to now + SESSION_TTL_DAYS, at most once per
 *   SESSION_REFRESH_INTERVAL_HOURS; the cookie is re-sent when it moves.
 * - last_seen_at is written at most once per SESSION_TOUCH_INTERVAL_MINUTES.
 */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  private get ttlMs(): number {
    return this.config.get('SESSION_TTL_DAYS', { infer: true }) * DAY;
  }

  private hash(token: string): string {
    return hashToken(token, this.config.get('TOKEN_PEPPER', { infer: true }));
  }

  cookieName(): string {
    return this.config.get('SESSION_COOKIE_NAME', { infer: true });
  }

  cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.config.get('COOKIE_SECURE', { infer: true }),
      sameSite: 'lax',
      path: '/',
      maxAge: this.ttlMs,
    };
  }

  /** Resolves the session cookie (if valid) and applies sliding expiry. Never creates. */
  async resolve(req: Request, res: Response): Promise<SessionContext | undefined> {
    const token = readCookie(req.headers.cookie, this.cookieName());
    if (!token || !TOKEN_SHAPE.test(token)) return undefined;

    const session = await this.prisma.anonymousSession.findUnique({
      where: { tokenHash: this.hash(token) },
      select: { id: true, expiresAt: true, revokedAt: true, lastSeenAt: true },
    });
    const now = Date.now();
    if (!session || session.revokedAt || !session.expiresAt || session.expiresAt.getTime() <= now) {
      return undefined;
    }

    let expiresAt = session.expiresAt;
    const lastRefresh = expiresAt.getTime() - this.ttlMs;
    const refreshEvery = this.config.get('SESSION_REFRESH_INTERVAL_HOURS', { infer: true }) * HOUR;
    const touchEvery = this.config.get('SESSION_TOUCH_INTERVAL_MINUTES', { infer: true }) * 60_000;

    if (now - lastRefresh >= refreshEvery) {
      expiresAt = new Date(now + this.ttlMs);
      await this.prisma.anonymousSession.update({
        where: { id: session.id },
        data: { expiresAt, lastSeenAt: new Date(now) },
      });
      res.cookie(this.cookieName(), token, this.cookieOptions());
    } else if (now - session.lastSeenAt.getTime() >= touchEvery) {
      // Fire and forget: a failed touch must not fail the request.
      this.prisma.anonymousSession
        .updateMany({
          where: { id: session.id, lastSeenAt: { lt: new Date(now - touchEvery) } },
          data: { lastSeenAt: new Date(now) },
        })
        .catch((error: unknown) =>
          this.logger.warn(`last_seen_at update failed: ${(error as Error).name}`),
        );
    }
    return { id: session.id, expiresAt };
  }

  /** POST /api/session: returns the current session or creates one (rate limited). */
  async ensure(
    req: Request,
    res: Response,
  ): Promise<{ session: SessionContext; created: boolean }> {
    if (req.tpSession) return { session: req.tpSession, created: false };

    await this.limits.consume(req, res, [
      RATE_LIMITS.sessionCreatePerIp,
      RATE_LIMITS.sessionCreateGlobal,
    ]);
    const token = generateToken();
    const expiresAt = new Date(Date.now() + this.ttlMs);
    const row = await this.prisma.anonymousSession.create({
      data: { tokenHash: this.hash(token), expiresAt },
      select: { id: true },
    });
    res.cookie(this.cookieName(), token, this.cookieOptions());
    const session = { id: row.id, expiresAt };
    req.tpSession = session;
    return { session, created: true };
  }
}

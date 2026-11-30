import '../common/request-context.js';
import { createHmac } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  SetMetadata,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { AppError } from '../common/app-error.js';
import type { Env } from '../config/env.js';
import { RedisService } from '../redis/redis.module.js';

type LimitKey = { [K in keyof Env]: Env[K] extends number ? K : never }[keyof Env];

export interface RateLimitPolicy {
  /** Bucket name, part of the Redis key. */
  name: string;
  /** Env setting holding the limit. */
  limit: LimitKey;
  windowMs: number;
  /**
   * session: per session (falls back to skipping when there is no session)
   * ip:      per client IP (skipped unless TRUST_PROXY_HOPS > 0, ADR-0021)
   * global:  one bucket for everyone
   */
  by: 'session' | 'ip' | 'global';
}

const POLICIES = 'tp:rate-limit-policies';
const SKIP_DEFAULT = 'tp:rate-limit-skip-default';

/** Adds route-specific limits on top of the default per-session/per-IP limit. */
export const RateLimit = (...policies: RateLimitPolicy[]) => SetMetadata(POLICIES, policies);
/** Excludes a route from the default limit (health checks). */
export const SkipDefaultRateLimit = () => SetMetadata(SKIP_DEFAULT, true);

const MINUTE = 60_000;

/**
 * Fixed-window rate limiting in Redis (works across API instances).
 * Fails open if Redis is unreachable: rate limiting is defence in depth here, and the
 * health check reports Redis as down.
 */
@Injectable()
export class RateLimitGuard implements CanActivate, OnModuleInit {
  private readonly logger = new Logger(RateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(RedisService) private readonly redis: RedisService,
  ) {}

  onModuleInit(): void {
    if (this.config.get('TRUST_PROXY_HOPS', { infer: true }) === 0) {
      this.logger.warn('TRUST_PROXY_HOPS=0: per-IP rate limits are disabled (client IP unknown)');
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.config.get('RATE_LIMIT_ENABLED', { infer: true })) return true;
    if (context.getType() !== 'http') return true;

    const targets = [context.getHandler(), context.getClass()];
    const policies = [
      ...(this.reflector.getAllAndMerge<RateLimitPolicy[]>(POLICIES, targets) ?? []),
    ];
    if (!this.reflector.getAllAndOverride<boolean>(SKIP_DEFAULT, targets)) {
      policies.push({
        name: 'default',
        limit: 'RATE_LIMIT_DEFAULT_PER_MINUTE',
        windowMs: MINUTE,
        by: 'session',
      });
    }

    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    for (const policy of policies) {
      const subject = this.subjectFor(policy, req);
      if (subject === null) continue;
      const limit = this.config.get(policy.limit, { infer: true }) as number;
      const result = await this.hit(policy, subject);
      if (result === null) continue;
      if (result.count > limit) {
        const retryAfterSeconds = Math.max(1, Math.ceil(result.resetMs / 1000));
        res.setHeader('Retry-After', String(retryAfterSeconds));
        throw new AppError(429, 'RATE_LIMITED', 'Too many requests, try again later', {
          retryAfterSeconds,
        });
      }
    }
    return true;
  }

  private subjectFor(policy: RateLimitPolicy, req: Request): string | null {
    switch (policy.by) {
      case 'global':
        return 'all';
      case 'session':
        return req.tpSession ? `s:${req.tpSession.id}` : this.ipSubject(req);
      case 'ip':
        return this.ipSubject(req);
    }
  }

  /** IPs are personal data: only an HMAC of the IP is stored in Redis. */
  private ipSubject(req: Request): string | null {
    if (this.config.get('TRUST_PROXY_HOPS', { infer: true }) === 0 || !req.ip) return null;
    const pepper = this.config.get('TOKEN_PEPPER', { infer: true });
    return `ip:${createHmac('sha256', pepper).update(req.ip).digest('base64url').slice(0, 22)}`;
  }

  private async hit(
    policy: RateLimitPolicy,
    subject: string,
  ): Promise<{ count: number; resetMs: number } | null> {
    const now = Date.now();
    const windowStart = Math.floor(now / policy.windowMs) * policy.windowMs;
    const key = `rl:${policy.name}:${subject}:${windowStart}`;
    try {
      const client = await this.redis.connected();
      const results = await client.multi().incr(key).pexpire(key, policy.windowMs).exec();
      const count = Number(results?.[0]?.[1] ?? 0);
      return { count, resetMs: windowStart + policy.windowMs - now };
    } catch (error) {
      this.logger.warn(`Rate limit check skipped: ${(error as Error).message}`);
      return null;
    }
  }
}

export const RATE_LIMITS = {
  sessionCreatePerIp: {
    name: 'session-create-ip',
    limit: 'RATE_LIMIT_SESSION_CREATE_PER_IP_PER_HOUR',
    windowMs: 60 * MINUTE,
    by: 'ip',
  },
  sessionCreateGlobal: {
    name: 'session-create-global',
    limit: 'RATE_LIMIT_SESSION_CREATE_GLOBAL_PER_MINUTE',
    windowMs: MINUTE,
    by: 'global',
  },
  exchangePerSession: {
    name: 'exchange-session',
    limit: 'RATE_LIMIT_EXCHANGE_PER_SESSION_PER_MINUTE',
    windowMs: MINUTE,
    by: 'session',
  },
  exchangePerIp: {
    name: 'exchange-ip',
    limit: 'RATE_LIMIT_EXCHANGE_PER_IP_PER_15_MINUTES',
    windowMs: 15 * MINUTE,
    by: 'ip',
  },
  uploadsPerSession: {
    name: 'uploads-session',
    limit: 'RATE_LIMIT_UPLOADS_PER_SESSION_PER_HOUR',
    windowMs: 60 * MINUTE,
    by: 'session',
  },
  previewsPerSession: {
    name: 'previews-session',
    limit: 'RATE_LIMIT_PREVIEWS_PER_SESSION_PER_HOUR',
    windowMs: 60 * MINUTE,
    by: 'session',
  },
} satisfies Record<string, RateLimitPolicy>;

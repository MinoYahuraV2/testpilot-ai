import '../common/request-context.js';
import { createHmac } from 'node:crypto';
import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnModuleInit,
  SetMetadata,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { AppError } from '../common/app-error.js';
import { ApiErrors } from '../common/swagger.js';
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
   * session: per session (per IP when there is no session)
   * ip:      per client IP (skipped unless TRUST_PROXY_HOPS > 0, ADR-0021)
   * global:  one bucket for everyone
   */
  by: 'session' | 'ip' | 'global';
}

const POLICIES = 'tp:rate-limit-policies';
const SKIP_DEFAULT = 'tp:rate-limit-skip-default';

/** Adds route-specific limits on top of the default limit, and documents the 429. */
export const RateLimit = (...policies: RateLimitPolicy[]) =>
  applyDecorators(SetMetadata(POLICIES, policies), ApiErrors(429));

/**
 * Documents the default limit (every route except @SkipDefaultRateLimit ones). Put it on
 * each controller class; openapi.e2e checks that no rate-limited operation lacks a 429.
 */
export const ApiRateLimited = () => ApiErrors(429);
/** Excludes a route from the default limit (health checks). */
export const SkipDefaultRateLimit = () => SetMetadata(SKIP_DEFAULT, true);

const MINUTE = 60_000;

export const DEFAULT_POLICY: RateLimitPolicy = {
  name: 'default',
  limit: 'RATE_LIMIT_DEFAULT_PER_MINUTE',
  windowMs: MINUTE,
  by: 'session',
};

/**
 * Fixed-window counters in Redis (shared by all API instances).
 * Fails open if Redis is unreachable: rate limiting is defence in depth here, and the
 * health check reports Redis as down.
 */
@Injectable()
export class RateLimitService implements OnModuleInit {
  private readonly logger = new Logger(RateLimitService.name);

  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(RedisService) private readonly redis: RedisService,
  ) {}

  onModuleInit(): void {
    if (this.config.get('TRUST_PROXY_HOPS', { infer: true }) === 0) {
      this.logger.warn('TRUST_PROXY_HOPS=0: per-IP rate limits are disabled (client IP unknown)');
    }
  }

  /** Counts one request against each policy; throws RATE_LIMITED when one is exceeded. */
  async consume(
    req: Request,
    res: Response | undefined,
    policies: RateLimitPolicy[],
  ): Promise<void> {
    if (!this.config.get('RATE_LIMIT_ENABLED', { infer: true })) return;
    for (const policy of policies) {
      const subject = this.subjectFor(policy, req);
      if (subject === null) continue;
      const limit = this.config.get(policy.limit, { infer: true }) as number;
      const result = await this.hit(policy, subject);
      if (result && result.count > limit) {
        const retryAfterSeconds = Math.max(1, Math.ceil(result.resetMs / 1000));
        res?.setHeader('Retry-After', String(retryAfterSeconds));
        throw new AppError(429, 'RATE_LIMITED', 'Too many requests, try again later', {
          retryAfterSeconds,
        });
      }
    }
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

  /** IPs are personal data: only an HMAC of the IP is used as the Redis key. */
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
    const prefix = this.config.get('RATE_LIMIT_KEY_PREFIX', { infer: true });
    const key = `${prefix}:${policy.name}:${subject}:${windowStart}`;
    try {
      const client = await this.redis.connected();
      const results = await client.multi().incr(key).pexpire(key, policy.windowMs).exec();
      return {
        count: Number(results?.[0]?.[1] ?? 0),
        resetMs: windowStart + policy.windowMs - now,
      };
    } catch (error) {
      this.logger.warn(`Rate limit check skipped: ${(error as Error).message}`);
      return null;
    }
  }
}

/** Global guard: default limit plus any @RateLimit policies on the route. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    const policies = [
      ...(this.reflector.getAllAndMerge<RateLimitPolicy[]>(POLICIES, targets) ?? []),
    ];
    if (!this.reflector.getAllAndOverride<boolean>(SKIP_DEFAULT, targets)) {
      policies.push(DEFAULT_POLICY);
    }
    const http = context.switchToHttp();
    await this.limits.consume(http.getRequest<Request>(), http.getResponse<Response>(), policies);
    return true;
  }
}

@Global()
@Module({ providers: [RateLimitService], exports: [RateLimitService] })
export class RateLimitModule {}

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
  exchangeGlobal: {
    name: 'exchange-global',
    limit: 'RATE_LIMIT_EXCHANGE_GLOBAL_PER_MINUTE',
    windowMs: MINUTE,
    by: 'global',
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

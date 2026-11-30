import '../common/request-context.js';
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestMiddleware,
  SetMetadata,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../common/app-error.js';
import type { Env } from '../config/env.js';
import { SessionService } from './session.service.js';

const PUBLIC = 'tp:public';

/** Route works without a session (health, limits, POST /api/session). */
export const Public = () => SetMetadata(PUBLIC, true);

/** Attaches req.tpSession when the cookie holds a valid session. */
@Injectable()
export class SessionMiddleware implements NestMiddleware {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      req.tpSession = await this.sessions.resolve(req, res);
      next();
    } catch (error) {
      next(error);
    }
  }
}

/** Global: every route needs a valid session unless marked @Public() (secure by default). */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    if (!context.switchToHttp().getRequest<Request>().tpSession) throw AppError.sessionRequired();
    return true;
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence in depth on top of SameSite=Lax: a browser request that changes state
 * must come from an allowed origin. Requests without an Origin header are not from a
 * cross-site browser context and are allowed.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(@Inject(ConfigService) private readonly config: ConfigService<Env, true>) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(req.method)) return true;
    const origin = req.headers.origin;
    if (origin === undefined) return true;
    if (this.config.get('WEB_ORIGINS', { infer: true }).includes(origin)) return true;
    throw new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed');
  }
}

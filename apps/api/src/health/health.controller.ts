import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import type { HealthResponse } from '@testpilot/shared-types';
import type { Response } from 'express';
import { RawResponse } from '../common/envelope.interceptor.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SkipDefaultRateLimit } from '../rate-limit/rate-limit.guard.js';
import { Public } from '../session/session.guards.js';
import { RedisService } from '../redis/redis.module.js';
import { APP_VERSION } from '../version.js';

@ApiTags('health')
@Controller('health')
@RawResponse()
@SkipDefaultRateLimit()
@Public()
export class HealthController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
  ) {}

  @Get()
  @ApiOkResponse({ description: 'All dependencies reachable' })
  @ApiServiceUnavailableResponse({ description: 'At least one dependency is down' })
  async check(@Res({ passthrough: true }) res: Response): Promise<HealthResponse> {
    const [database, redis] = await Promise.all([this.prisma.ping(), this.redis.ping()]);
    const ok = database && redis;
    res.status(ok ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return {
      status: ok ? 'ok' : 'degraded',
      checks: { database: database ? 'up' : 'down', redis: redis ? 'up' : 'down' },
      version: APP_VERSION,
      timestamp: new Date().toISOString(),
    };
  }
}

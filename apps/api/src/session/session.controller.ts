import { ApiRateLimited } from '../rate-limit/rate-limit.guard.js';
import { Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { type SessionResponse, sessionResponseSchema } from '@testpilot/api-contract';
import type { Request, Response } from 'express';
import { ApiData, ApiErrors } from '../common/swagger.js';
import { Public } from './session.guards.js';
import { SessionService } from './session.service.js';

@ApiTags('session')
@Controller('session')
@ApiRateLimited()
export class SessionController {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  @Post()
  @Public()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Get or create the anonymous session',
    description:
      'Called by the web app on start. Sets the httpOnly session cookie when a new session is created. ' +
      'Creating sessions is rate limited; refreshing an existing one is not.',
  })
  @ApiData(sessionResponseSchema)
  @ApiErrors(403, 429)
  async ensure(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionResponse> {
    const { session, created } = await this.sessions.ensure(req, res);
    return { expiresAt: session.expiresAt.toISOString(), created };
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AccessLink,
  type AccessLinkStatus,
  accessLinkSchema,
  accessLinkStatusSchema,
  type CreateProjectResponse,
  createProjectResponseSchema,
  createProjectSchema,
  exchangeAccessLinkResponseSchema,
  exchangeAccessLinkSchema,
  type Project,
  projectSchema,
  updateProjectSchema,
} from '@testpilot/api-contract';
import { z } from 'zod';
import { WithMeta } from '../common/envelope.interceptor.js';
import { ApiData, ApiErrors } from '../common/swagger.js';
import { UuidPipe } from '../common/validation.js';
import { ApiRateLimited, RATE_LIMITS, RateLimit } from '../rate-limit/rate-limit.guard.js';
import { SessionId } from '../session/session-id.decorator.js';
import { ProjectsService } from './projects.service.js';

@ApiTags('projects')
@Controller('projects')
@ApiRateLimited()
export class ProjectsController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Get()
  @ApiOperation({ summary: 'Projects the current session can open (most recently opened first)' })
  @ApiData(z.array(projectSchema))
  @ApiErrors(401)
  async list(@SessionId() sessionId: string): Promise<WithMeta<Project[], { total: number }>> {
    const projects = await this.projects.list(sessionId);
    return new WithMeta(projects, { total: projects.length });
  }

  @Post()
  @ApiOperation({
    summary: 'Create a project',
    description: 'Returns the access link token once. The server stores only its HMAC.',
  })
  @ApiData(createProjectResponseSchema, 201)
  @ApiErrors(400, 401, 403, 409)
  create(
    @SessionId() sessionId: string,
    @Body({ schema: createProjectSchema }) body: z.output<typeof createProjectSchema>,
  ): Promise<CreateProjectResponse> {
    return this.projects.create(sessionId, body);
  }

  @Get(':id')
  @ApiData(projectSchema)
  @ApiErrors(400, 401, 404)
  get(@SessionId() sessionId: string, @Param('id', UuidPipe) id: string): Promise<Project> {
    return this.projects.get(sessionId, id);
  }

  @Patch(':id')
  @ApiData(projectSchema)
  @ApiErrors(400, 401, 403, 404)
  update(
    @SessionId() sessionId: string,
    @Param('id', UuidPipe) id: string,
    @Body({ schema: updateProjectSchema }) body: z.output<typeof updateProjectSchema>,
  ): Promise<Project> {
    return this.projects.update(sessionId, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiOperation({ summary: 'Delete a project and everything in it (no undo)' })
  @ApiErrors(400, 401, 403, 404)
  async remove(@SessionId() sessionId: string, @Param('id', UuidPipe) id: string): Promise<void> {
    await this.projects.remove(sessionId, id);
  }

  @Get(':id/access-links/current')
  @ApiOperation({
    summary: 'When the current access link was issued and last used (never the token)',
  })
  @ApiData(accessLinkStatusSchema)
  @ApiErrors(400, 401, 404)
  linkStatus(
    @SessionId() sessionId: string,
    @Param('id', UuidPipe) id: string,
  ): Promise<AccessLinkStatus> {
    return this.projects.linkStatus(sessionId, id);
  }

  @Post(':id/access-links')
  @ApiOperation({
    summary: 'Issue a new access link',
    description:
      'Revokes the previous link and removes access for every session that joined through it. ' +
      'The token is returned once.',
  })
  @ApiData(accessLinkSchema, 201)
  @ApiErrors(400, 401, 403, 404)
  reissue(@SessionId() sessionId: string, @Param('id', UuidPipe) id: string): Promise<AccessLink> {
    return this.projects.reissueLink(sessionId, id);
  }
}

@ApiTags('projects')
@Controller('access-links')
@ApiRateLimited()
export class AccessLinksController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Post('exchange')
  @HttpCode(200)
  @RateLimit(RATE_LIMITS.exchangePerSession, RATE_LIMITS.exchangePerIp, RATE_LIMITS.exchangeGlobal)
  @ApiOperation({
    summary: 'Exchange an access link token for access to its project',
    description:
      'The web app reads the token from the URL fragment (#t=...) and posts it here; it never ' +
      'appears in a URL sent to a server. Invalid, revoked and unknown tokens all return 404.',
  })
  @ApiData(exchangeAccessLinkResponseSchema)
  @ApiErrors(400, 401, 403, 404, 429)
  exchange(
    @SessionId() sessionId: string,
    @Body({ schema: exchangeAccessLinkSchema }) body: z.output<typeof exchangeAccessLinkSchema>,
  ): Promise<{ projectId: string }> {
    return this.projects.exchange(sessionId, body.token);
  }
}

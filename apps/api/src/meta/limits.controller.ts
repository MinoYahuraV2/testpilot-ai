import { ApiRateLimited } from '../rate-limit/rate-limit.guard.js';
import { Controller, Get, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags } from '@nestjs/swagger';
import { type LimitsResponse, limitsResponseSchema } from '@testpilot/api-contract';
import { ApiData } from '../common/swagger.js';
import type { Env } from '../config/env.js';
import { Public } from '../session/session.guards.js';

/** Public, read-only limits so the UI can validate before sending (counters, file checks). */
@ApiTags('meta')
@Controller('limits')
@ApiRateLimited()
@Public()
export class LimitsController {
  constructor(@Inject(ConfigService) private readonly config: ConfigService<Env, true>) {}

  @Get()
  @ApiData(limitsResponseSchema)
  get(): LimitsResponse {
    const get = <K extends keyof Env>(key: K) => this.config.get(key, { infer: true });
    return {
      manualTextMaxChars: get('LIMIT_MANUAL_TEXT_MAX_CHARS'),
      uploadTextMaxChars: get('LIMIT_UPLOAD_TEXT_MAX_CHARS'),
      uploadMaxBytes: get('LIMIT_UPLOAD_MAX_BYTES'),
      uploadMaxPdfPages: get('LIMIT_UPLOAD_MAX_PAGES'),
      uploadFileTypes: ['pdf', 'docx', 'txt'],
      projectsPerSession: get('LIMIT_PROJECTS_PER_SESSION'),
      requirementItemsPerGeneration: get('LIMIT_REQUIREMENT_ITEMS_PER_GENERATION'),
    };
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Module,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createRequirementSchema,
  type PreviewResponse,
  previewRequirementSchema,
  previewResponseSchema,
  type Requirement,
  requirementSchema,
  type RequirementSummary,
  requirementSummarySchema,
  type UploadResponse,
  updateRequirementSchema,
  uploadResponseSchema,
} from '@testpilot/api-contract';
import { z } from 'zod';
import { WithMeta } from '../common/envelope.interceptor.js';
import { ApiData, ApiErrors } from '../common/swagger.js';
import { UuidPipe } from '../common/validation.js';
import { ApiRateLimited, RATE_LIMITS, RateLimit } from '../rate-limit/rate-limit.guard.js';
import { SessionId } from '../session/session-id.decorator.js';
import { RequirementsService } from './requirements.service.js';
import { UploadInterceptor } from './upload.interceptor.js';

@ApiTags('requirements')
@Controller('projects/:id')
@ApiRateLimited()
export class ProjectRequirementsController {
  constructor(@Inject(RequirementsService) private readonly requirements: RequirementsService) {}

  @Get('requirements')
  @ApiData(z.array(requirementSummarySchema))
  @ApiErrors(400, 401, 404)
  async list(
    @SessionId() sessionId: string,
    @Param('id', UuidPipe) projectId: string,
  ): Promise<WithMeta<RequirementSummary[], { total: number }>> {
    const rows = await this.requirements.list(sessionId, projectId);
    return new WithMeta(rows, { total: rows.length });
  }

  @Post('requirements/preview')
  @HttpCode(200)
  @RateLimit(RATE_LIMITS.previewsPerSession)
  @ApiOperation({
    summary: 'Clean up manual text and split it into items (nothing is saved)',
    description:
      'Manual text may have at most LIMIT_MANUAL_TEXT_MAX_CHARS characters after clean-up.',
  })
  @ApiData(previewResponseSchema)
  @ApiErrors(400, 401, 403, 404, 413, 422, 429, 503)
  preview(
    @SessionId() sessionId: string,
    @Param('id', UuidPipe) projectId: string,
    @Body({ schema: previewRequirementSchema }) body: z.output<typeof previewRequirementSchema>,
  ): Promise<PreviewResponse> {
    return this.requirements.preview(sessionId, projectId, body.text);
  }

  @Post('uploads')
  @RateLimit(RATE_LIMITS.uploadsPerSession)
  @UseInterceptors(UploadInterceptor)
  @ApiOperation({
    summary: 'Upload a PDF, DOCX or TXT file and preview its text and items',
    description:
      'The file is checked by extension and content, stored (retained 30 days) and its text ' +
      'extracted. Save it as a requirement with POST /requirements and the returned uploadedFileId; ' +
      'uploads not used within 24 hours are deleted.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiData(uploadResponseSchema, 201)
  @ApiErrors(400, 401, 403, 404, 413, 415, 422, 429, 503)
  upload(
    @SessionId() sessionId: string,
    @Param('id', UuidPipe) projectId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<UploadResponse> {
    return this.requirements.upload(sessionId, projectId, file);
  }

  @Post('requirements')
  @ApiOperation({
    summary: 'Save a requirement with its items',
    description: 'Items get new project-wide codes (REQ-001, ...) in the order given.',
  })
  @ApiData(requirementSchema, 201)
  @ApiErrors(400, 401, 403, 404, 409, 413, 503)
  create(
    @SessionId() sessionId: string,
    @Param('id', UuidPipe) projectId: string,
    @Body({ schema: createRequirementSchema }) body: z.output<typeof createRequirementSchema>,
  ): Promise<Requirement> {
    return this.requirements.create(sessionId, projectId, body);
  }
}

@ApiTags('requirements')
@Controller('requirements')
@ApiRateLimited()
export class RequirementsController {
  constructor(@Inject(RequirementsService) private readonly requirements: RequirementsService) {}

  @Get(':id')
  @ApiData(requirementSchema)
  @ApiErrors(400, 401, 404)
  get(@SessionId() sessionId: string, @Param('id', UuidPipe) id: string): Promise<Requirement> {
    return this.requirements.get(sessionId, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Edit a requirement',
    description:
      'Send the full item list to change items: items with a code keep it, items without one get ' +
      'new codes, and items left out are removed (their codes are never reused). Not allowed while ' +
      'a generation for the requirement is running (409 REQUIREMENT_LOCKED).',
  })
  @ApiData(requirementSchema)
  @ApiErrors(400, 401, 403, 404, 409, 413, 503)
  update(
    @SessionId() sessionId: string,
    @Param('id', UuidPipe) id: string,
    @Body({ schema: updateRequirementSchema }) body: z.output<typeof updateRequirementSchema>,
  ): Promise<Requirement> {
    return this.requirements.update(sessionId, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiOperation({ summary: 'Delete a requirement, its items and its uploaded file' })
  @ApiErrors(400, 401, 403, 404, 409)
  async remove(@SessionId() sessionId: string, @Param('id', UuidPipe) id: string): Promise<void> {
    await this.requirements.remove(sessionId, id);
  }
}

@Module({
  controllers: [ProjectRequirementsController, RequirementsController],
  providers: [RequirementsService, UploadInterceptor],
})
export class RequirementsModule {}

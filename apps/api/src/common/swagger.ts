import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { ERROR_CODES } from '@testpilot/api-contract';
import { z } from 'zod';

type JsonSchema = Record<string, unknown>;

function toOpenApi(schema: z.ZodType): JsonSchema {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
    io: 'output',
    unrepresentable: 'any',
  }) as JsonSchema;
  return rest;
}

/** Documents a { data: <schema> } success response. */
export function ApiData(schema: z.ZodType, status = 200, description = 'Success') {
  return ApiResponse({
    status,
    description,
    schema: { type: 'object', required: ['data'], properties: { data: toOpenApi(schema) } },
  });
}

const errorSchema: JsonSchema = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message', 'requestId'],
      properties: {
        code: { type: 'string', enum: [...ERROR_CODES] },
        message: { type: 'string' },
        details: {},
        requestId: { type: 'string' },
      },
    },
  },
};

const ERROR_DESCRIPTIONS: Record<number, string> = {
  400: 'VALIDATION_FAILED or INVALID_ID',
  401: 'SESSION_REQUIRED',
  403: 'ORIGIN_NOT_ALLOWED',
  404: 'NOT_FOUND (also when the resource belongs to another session)',
  409: 'Conflict (see error.code)',
  413: 'FILE_TOO_LARGE or TEXT_TOO_LONG',
  415: 'UNSUPPORTED_FILE_TYPE',
  422: 'File could not be processed (see error.code)',
  429: 'RATE_LIMITED',
  503: 'AI_ENGINE_UNAVAILABLE',
};

/** Documents error responses (all use the error envelope). */
export function ApiErrors(...statuses: number[]) {
  return applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: ERROR_DESCRIPTIONS[status] ?? 'Error',
        schema: errorSchema,
      }),
    ),
  );
}

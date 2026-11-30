import { Injectable, type PipeTransform, StandardSchemaValidationPipe } from '@nestjs/common';
import type { FieldIssue } from '@testpilot/api-contract';
import { AppError } from './app-error.js';

/** Validates every @Body/@Query/@Param({ schema }) and reports issues as VALIDATION_FAILED. */
export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    transform: true,
    exceptionFactory: (issues) => {
      const details: FieldIssue[] = issues.map((issue) => ({
        path: (issue.path ?? [])
          .map((segment) =>
            typeof segment === 'object' && segment !== null && 'key' in segment
              ? String(segment.key)
              : String(segment),
          )
          .join('.'),
        message: issue.message,
      }));
      return new AppError(400, 'VALIDATION_FAILED', 'The request is invalid', details);
    },
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `@Param('id', UuidPipe)`: malformed ids are 400 INVALID_ID (reveals nothing, ADR-0016). */
@Injectable()
export class UuidPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (typeof value !== 'string' || !UUID.test(value)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid id');
    }
    return value.toLowerCase();
  }
}

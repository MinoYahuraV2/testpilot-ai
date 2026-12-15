import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ApiErrorBody, ErrorCode } from '@testpilot/api-contract';
import type { Request, Response } from 'express';
import { Prisma } from '../generated/prisma/client.js';
import { AppError } from './app-error.js';
import { requestIdOf } from './request-context.js';

const STATUS_CODES: Record<number, ErrorCode> = {
  400: 'VALIDATION_FAILED',
  401: 'SESSION_REQUIRED',
  403: 'ORIGIN_NOT_ALLOWED',
  404: 'NOT_FOUND',
  413: 'FILE_TOO_LARGE',
  415: 'UNSUPPORTED_FILE_TYPE',
  429: 'RATE_LIMITED',
};

const SAFE_MESSAGES: Partial<Record<ErrorCode, string>> = {
  VALIDATION_FAILED: 'The request is invalid',
  NOT_FOUND: 'Resource not found',
  FILE_TOO_LARGE: 'The request body is too large',
  RATE_LIMITED: 'Too many requests, try again later',
};

/**
 * One place that turns every error into the error envelope (ADR-0015).
 * Unexpected errors become 500 INTERNAL_ERROR; their details go to the log only,
 * and never include request bodies or Prisma query arguments.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = requestIdOf(req);

    const { status, body, headers } = this.toResponse(exception, requestId);
    if (status >= 500) this.logUnexpected(exception, requestId);
    if (res.headersSent) return;
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    res.status(status).json(body);
  }

  private toResponse(
    exception: unknown,
    requestId: string,
  ): { status: number; body: ApiErrorBody; headers: Record<string, string> } {
    const headers: Record<string, string> = {};
    if (exception instanceof AppError) {
      if (exception.code === 'RATE_LIMITED') {
        const retry = (exception.details as { retryAfterSeconds?: number } | undefined)
          ?.retryAfterSeconds;
        if (retry) headers['Retry-After'] = String(retry);
      }
      return {
        status: exception.status,
        headers,
        body: {
          error: {
            code: exception.code,
            message: exception.message,
            ...(exception.details === undefined ? {} : { details: exception.details }),
            requestId,
          },
        },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = STATUS_CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_FAILED');
      return {
        status,
        headers,
        body: {
          error: {
            code,
            message:
              SAFE_MESSAGES[code] ?? (status >= 500 ? 'Internal server error' : 'Request failed'),
            requestId,
          },
        },
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      headers,
      body: { error: { code: 'INTERNAL_ERROR', message: 'Internal server error', requestId } },
    };
  }

  private logUnexpected(exception: unknown, requestId: string): void {
    // Prisma messages embed query arguments (possibly requirement text): log metadata only.
    if (
      exception instanceof Prisma.PrismaClientKnownRequestError ||
      exception instanceof Prisma.PrismaClientValidationError
    ) {
      const code = 'code' in exception ? exception.code : undefined;
      this.logger.error(
        `Database error ${exception.name} code=${code ?? 'none'} requestId=${requestId}`,
      );
      return;
    }
    if (exception instanceof Error) {
      // Messages can carry user content (e.g. a parser quoting its input), so only the
      // error type and sanitized stack frames are logged (review finding M2).
      this.logger.error(
        `Unhandled ${safeName(exception)} requestId=${requestId}`,
        sanitizeStack(exception.stack),
      );
      return;
    }
    this.logger.error(`Unhandled non-error exception requestId=${requestId}`);
  }
}

const NAME = /^[A-Za-z][A-Za-z0-9_.]{0,63}$/;
/** `at fn (path:line:col)` or `at path:line:col`; path is absolute, node: or file:. */
const FRAME =
  /^at (?:[\w$.<>[\] ]+ \()?(?:file:\/\/\/|node:|[A-Za-z]:[\\/]|\/)[^\s()]*:\d+:\d+\)?$/;

function safeName(error: Error): string {
  const name = error.constructor?.name || error.name;
  return NAME.test(name) ? name : 'Error';
}

/** Keeps only "at fn (file:line:col)" frames: no message line, no user data. */
export function sanitizeStack(stack: string | undefined, maxFrames = 15): string | undefined {
  if (!stack) return undefined;
  const frames = stack
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => FRAME.test(line))
    .slice(0, maxFrames);
  return frames.length > 0 ? frames.join('\n') : undefined;
}

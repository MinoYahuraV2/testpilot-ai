import type { ErrorCode } from '@testpilot/api-contract';

/**
 * Expected, user-facing error. The exception filter turns it into the error envelope.
 * `message` must never contain requirement content, tokens or file names.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static notFound(what = 'Resource'): AppError {
    // Same response whether the row is missing or belongs to someone else (ADR-0016).
    return new AppError(404, 'NOT_FOUND', `${what} not found`);
  }

  static sessionRequired(): AppError {
    return new AppError(401, 'SESSION_REQUIRED', 'A valid session is required');
  }
}

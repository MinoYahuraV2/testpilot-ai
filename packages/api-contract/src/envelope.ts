/**
 * Response envelope and error contract (ADR-0015).
 *
 * Success: { "data": T, "meta"?: {...} }
 * Error:   { "error": { "code", "message", "details"?, "requestId" } }
 */

export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'INVALID_ID',
  'NOT_FOUND',
  'SESSION_REQUIRED',
  'ORIGIN_NOT_ALLOWED',
  'RATE_LIMITED',
  'PROJECT_LIMIT_REACHED',
  'TEXT_TOO_LONG',
  'FILE_REQUIRED',
  'FILE_TOO_LARGE',
  'ARCHIVE_EXPANSION_TOO_LARGE',
  'UNSUPPORTED_FILE_TYPE',
  'TOO_MANY_PAGES',
  'ENCRYPTED_FILE',
  'NO_EXTRACTABLE_TEXT',
  'CORRUPT_FILE',
  'UNSUPPORTED_ENCODING',
  'UPLOAD_ALREADY_USED',
  'REQUIREMENT_LOCKED',
  'UNKNOWN_ITEM_CODE',
  'AI_ENGINE_UNAVAILABLE',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
    requestId: string;
  };
}

export interface ApiSuccess<T, M = undefined> {
  data: T;
  meta?: M;
}

/** One validation problem, as returned in error.details for VALIDATION_FAILED. */
export interface FieldIssue {
  path: string;
  message: string;
}

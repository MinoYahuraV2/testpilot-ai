/**
 * Domain enums shared by web and api.
 *
 * These mirror the Postgres enums in prisma/schema.prisma. apps/api has a
 * test (enum-parity) that fails if the two drift apart.
 */

export const SOURCE_TYPES = ['MANUAL', 'PDF', 'DOCX', 'TXT'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const GENERATION_STATUSES = [
  'PENDING',
  'PROCESSING',
  'REVIEW_REQUIRED',
  'COMPLETED',
  'FAILED',
] as const;
export type GenerationStatus = (typeof GENERATION_STATUSES)[number];

export const TEST_TYPES = [
  'POSITIVE',
  'NEGATIVE',
  'BOUNDARY_VALUE',
  'EQUIVALENCE_PARTITION',
  'INPUT_VALIDATION',
  'FUNCTIONAL',
  'UI',
  'DECISION_TABLE',
  'STATE_TRANSITION',
] as const;
export type TestType = (typeof TEST_TYPES)[number];

export const PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const TEST_CASE_STATUSES = ['DRAFT', 'APPROVED', 'REJECTED'] as const;
export type TestCaseStatus = (typeof TEST_CASE_STATUSES)[number];

export const TEST_CASE_DELETION_REASONS = ['SUPERSEDED', 'USER_DELETED'] as const;
export type TestCaseDeletionReason = (typeof TEST_CASE_DELETION_REASONS)[number];

export const OUTPUT_LANGUAGES = ['EN', 'TH'] as const;
export type OutputLanguage = (typeof OUTPUT_LANGUAGES)[number];

export const EXPORT_FORMATS = ['XLSX', 'CSV', 'JSON'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const ACCESS_GRANTS = ['CREATOR', 'ACCESS_LINK'] as const;
export type AccessGrant = (typeof ACCESS_GRANTS)[number];

export const JOB_STATUSES = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** Response shape of GET /api/health. */
export interface HealthResponse {
  status: 'ok' | 'degraded';
  checks: {
    database: 'up' | 'down';
    redis: 'up' | 'down';
  };
  version: string;
  timestamp: string;
}

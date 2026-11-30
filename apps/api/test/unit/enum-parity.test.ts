import * as shared from '@testpilot/shared-types';
import { describe, expect, it } from 'vitest';
import * as db from '../../src/generated/prisma/enums.js';

/** packages/shared-types mirrors the Prisma enums; this fails if they drift. */
const pairs: [string, readonly string[], Record<string, string>][] = [
  ['SourceType', shared.SOURCE_TYPES, db.SourceType],
  ['GenerationStatus', shared.GENERATION_STATUSES, db.GenerationStatus],
  ['TestType', shared.TEST_TYPES, db.TestType],
  ['Priority', shared.PRIORITIES, db.Priority],
  ['TestCaseStatus', shared.TEST_CASE_STATUSES, db.TestCaseStatus],
  ['TestCaseDeletionReason', shared.TEST_CASE_DELETION_REASONS, db.TestCaseDeletionReason],
  ['OutputLanguage', shared.OUTPUT_LANGUAGES, db.OutputLanguage],
  ['ExportFormat', shared.EXPORT_FORMATS, db.ExportFormat],
  ['JobStatus', shared.JOB_STATUSES, db.JobStatus],
  ['AccessGrant', shared.ACCESS_GRANTS, db.AccessGrant],
];

describe('shared-types enum parity with Prisma', () => {
  it.each(pairs)('%s matches', (_name, sharedValues, prismaEnum) => {
    expect([...sharedValues].sort()).toEqual(Object.values(prismaEnum).sort());
  });
});

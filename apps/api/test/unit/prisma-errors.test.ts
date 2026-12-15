import { describe, expect, it } from 'vitest';
import { isUniqueViolationOn } from '../../src/common/prisma-errors.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { UPLOAD_UNIQUE_INDEX } from '../../src/requirements/requirements.service.js';

const p2002 = (meta: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta,
  });

const adapterMeta = (index: string) => ({
  driverAdapterError: {
    cause: { kind: 'UniqueConstraintViolation', constraint: { index } },
  },
});

describe('isUniqueViolationOn (S7-09)', () => {
  it('matches only the named unique index', () => {
    expect(isUniqueViolationOn(p2002(adapterMeta(UPLOAD_UNIQUE_INDEX)), UPLOAD_UNIQUE_INDEX)).toBe(
      true,
    );
    expect(
      isUniqueViolationOn(
        p2002(adapterMeta('requirement_items_project_id_code_key')),
        UPLOAD_UNIQUE_INDEX,
      ),
    ).toBe(false);
    expect(isUniqueViolationOn(p2002({ target: UPLOAD_UNIQUE_INDEX }), UPLOAD_UNIQUE_INDEX)).toBe(
      true,
    );
    expect(isUniqueViolationOn(p2002({}), UPLOAD_UNIQUE_INDEX)).toBe(false);
  });

  it('ignores other errors', () => {
    const fk = new Prisma.PrismaClientKnownRequestError('FK', {
      code: 'P2003',
      clientVersion: 'test',
    });
    expect(isUniqueViolationOn(fk, UPLOAD_UNIQUE_INDEX)).toBe(false);
    expect(isUniqueViolationOn(new Error('x'), UPLOAD_UNIQUE_INDEX)).toBe(false);
  });

  it('names the index that exists in the database', () => {
    expect(UPLOAD_UNIQUE_INDEX).toBe('requirements_uploaded_file_id_project_id_key');
  });
});

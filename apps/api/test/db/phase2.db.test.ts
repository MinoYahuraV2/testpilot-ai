import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { Prisma, PrismaClient } from '../../src/generated/prisma/client.js';

/** Phase 2 schema rules: session access, requirement item soft delete, one file per requirement. */

let prisma: PrismaClient;

beforeAll(async () => {
  prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: inject('testDatabaseUrl') }),
  });
});

afterAll(async () => {
  await prisma?.$disconnect();
});

const hash = () => randomBytes(32).toString('hex');

function pgCode(error: unknown): string | undefined {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = error.meta as { driverAdapterError?: { cause?: { originalCode?: string } } };
    return meta?.driverAdapterError?.cause?.originalCode ?? error.code;
  }
  return undefined;
}

async function expectDbError(promise: Promise<unknown>, codes: string[]) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'expected the database to reject this write').toBeDefined();
  expect(codes).toContain(pgCode(error));
}

const UNIQUE = ['P2002', '23505'];
const CHECK = ['P2004', '23514'];

async function sessionAndProject() {
  const session = await prisma.anonymousSession.create({ data: { tokenHash: hash() } });
  const project = await prisma.project.create({
    data: {
      name: 'P',
      ownerSessionId: session.id,
      sessionAccess: { create: { sessionId: session.id, grantedVia: 'CREATOR' } },
    },
  });
  return { session, project };
}

describe('project_session_access', () => {
  it('allows one row per session and project', async () => {
    const { session, project } = await sessionAndProject();
    await expectDbError(
      prisma.projectSessionAccess.create({
        data: { sessionId: session.id, projectId: project.id, grantedVia: 'CREATOR' },
      }),
      UNIQUE,
    );
  });

  it('requires a link for ACCESS_LINK rows and forbids one for CREATOR rows', async () => {
    const { project } = await sessionAndProject();
    const other = await prisma.anonymousSession.create({ data: { tokenHash: hash() } });
    const link = await prisma.projectAccessToken.create({
      data: { projectId: project.id, tokenHash: hash() },
    });
    await expectDbError(
      prisma.projectSessionAccess.create({
        data: { sessionId: other.id, projectId: project.id, grantedVia: 'ACCESS_LINK' },
      }),
      CHECK,
    );
    await expectDbError(
      prisma.projectSessionAccess.create({
        data: {
          sessionId: other.id,
          projectId: project.id,
          grantedVia: 'CREATOR',
          accessTokenId: link.id,
        },
      }),
      CHECK,
    );
    await expect(
      prisma.projectSessionAccess.create({
        data: {
          sessionId: other.id,
          projectId: project.id,
          grantedVia: 'ACCESS_LINK',
          accessTokenId: link.id,
        },
      }),
    ).resolves.toBeDefined();
  });

  it('can revoke all access granted by one link with a single delete', async () => {
    const { session, project } = await sessionAndProject();
    const link = await prisma.projectAccessToken.create({
      data: { projectId: project.id, tokenHash: hash() },
    });
    const joiners = await Promise.all(
      [1, 2].map(() => prisma.anonymousSession.create({ data: { tokenHash: hash() } })),
    );
    await prisma.projectSessionAccess.createMany({
      data: joiners.map((s) => ({
        sessionId: s.id,
        projectId: project.id,
        grantedVia: 'ACCESS_LINK' as const,
        accessTokenId: link.id,
      })),
    });
    await prisma.projectSessionAccess.deleteMany({ where: { accessTokenId: link.id } });
    const rows = await prisma.projectSessionAccess.findMany({ where: { projectId: project.id } });
    expect(rows.map((r) => r.sessionId)).toEqual([session.id]);
  });

  it('is removed with its session or project', async () => {
    const { session, project } = await sessionAndProject();
    await prisma.anonymousSession.delete({ where: { id: session.id } });
    expect(await prisma.projectSessionAccess.count({ where: { projectId: project.id } })).toBe(0);
    expect(await prisma.project.count({ where: { id: project.id } })).toBe(1);
  });
});

describe('requirement items (phase 2 columns)', () => {
  it('keeps soft-deleted codes reserved and rejects page numbers below 1', async () => {
    const { project } = await sessionAndProject();
    const req = await prisma.requirement.create({
      data: {
        projectId: project.id,
        title: 'R',
        content: 'c',
        contentHash: hash(),
        sourceType: 'MANUAL',
      },
    });
    await prisma.requirementItem.create({
      data: {
        projectId: project.id,
        requirementId: req.id,
        code: 'REQ-001',
        content: 'a',
        heading: '1. Login',
        sourcePage: 1,
        orderIndex: 0,
        deletedAt: new Date(),
      },
    });
    await expectDbError(
      prisma.requirementItem.create({
        data: {
          projectId: project.id,
          requirementId: req.id,
          code: 'REQ-001',
          content: 'b',
          orderIndex: 0,
        },
      }),
      UNIQUE,
    );
    await expectDbError(
      prisma.requirementItem.create({
        data: {
          projectId: project.id,
          requirementId: req.id,
          code: 'REQ-002',
          content: 'b',
          orderIndex: 1,
          sourcePage: 0,
        },
      }),
      CHECK,
    );
  });
});

describe('requirements', () => {
  it('allow at most one requirement per uploaded file', async () => {
    const { project } = await sessionAndProject();
    const file = await prisma.uploadedFile.create({
      data: {
        projectId: project.id,
        originalFilename: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        sha256: hash(),
        storageKey: `k/${hash()}`,
      },
    });
    const data = {
      projectId: project.id,
      uploadedFileId: file.id,
      title: 'R',
      content: 'c',
      contentHash: hash(),
      sourceType: 'PDF' as const,
    };
    await prisma.requirement.create({ data });
    await expectDbError(prisma.requirement.create({ data }), UNIQUE);
  });
});

describe('code review M4/M5: cross-project references are impossible', () => {
  const FK = ['P2003', '23503'];

  it('M4: an access grant cannot point to another project link', async () => {
    const a = await sessionAndProject();
    const b = await sessionAndProject();
    const linkOfB = await prisma.projectAccessToken.create({
      data: { projectId: b.project.id, tokenHash: hash() },
    });
    const joiner = await prisma.anonymousSession.create({ data: { tokenHash: hash() } });
    await expectDbError(
      prisma.projectSessionAccess.create({
        data: {
          sessionId: joiner.id,
          projectId: a.project.id,
          grantedVia: 'ACCESS_LINK',
          accessTokenId: linkOfB.id,
        },
      }),
      FK,
    );
  });

  it('M5: a requirement cannot use an upload of another project', async () => {
    const a = await sessionAndProject();
    const b = await sessionAndProject();
    const fileOfB = await prisma.uploadedFile.create({
      data: {
        projectId: b.project.id,
        originalFilename: 'b.txt',
        mimeType: 'text/plain',
        sizeBytes: 1,
        sha256: hash(),
        storageKey: `k/${hash()}`,
      },
    });
    await expectDbError(
      prisma.requirement.create({
        data: {
          projectId: a.project.id,
          uploadedFileId: fileOfB.id,
          title: 'R',
          content: 'c',
          contentHash: hash(),
          sourceType: 'TXT',
        },
      }),
      FK,
    );
  });

  it('M5: an upload in use cannot be deleted directly, but a project delete removes both', async () => {
    const { project } = await sessionAndProject();
    const file = await prisma.uploadedFile.create({
      data: {
        projectId: project.id,
        originalFilename: 'a.txt',
        mimeType: 'text/plain',
        sizeBytes: 1,
        sha256: hash(),
        storageKey: `k/${hash()}`,
      },
    });
    await prisma.requirement.create({
      data: {
        projectId: project.id,
        uploadedFileId: file.id,
        title: 'R',
        content: 'c',
        contentHash: hash(),
        sourceType: 'TXT',
      },
    });
    await expectDbError(prisma.uploadedFile.delete({ where: { id: file.id } }), FK);
    await prisma.project.delete({ where: { id: project.id } });
    expect(await prisma.uploadedFile.count({ where: { id: file.id } })).toBe(0);
  });

  it('H2: at most one active link per project; revoked links may accumulate', async () => {
    const { project } = await sessionAndProject();
    await prisma.projectAccessToken.create({
      data: { projectId: project.id, tokenHash: hash(), revokedAt: new Date() },
    });
    await prisma.projectAccessToken.create({ data: { projectId: project.id, tokenHash: hash() } });
    await expectDbError(
      prisma.projectAccessToken.create({ data: { projectId: project.id, tokenHash: hash() } }),
      ['P2002', '23505'],
    );
  });
});

describe('review fixes migration', () => {
  const migrationSql = () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../../prisma/migrations');
    const name = readdirSync(dir).find((entry) => entry.endsWith('_review_fixes_integrity'))!;
    return readFileSync(join(dir, name, 'migration.sql'), 'utf8');
  };

  it('L3: the owner-grant backfill adds missing CREATOR grants, idempotently and only for live owners', async () => {
    const sql = migrationSql();
    const start = sql.indexOf('INSERT INTO "project_session_access"');
    const backfill = sql.slice(start, sql.indexOf(';', start) + 1);
    expect(backfill).toContain('ON CONFLICT');

    const owner = await prisma.anonymousSession.create({ data: { tokenHash: hash() } });
    // A pre-Phase-2 style project: owner set, but no access row.
    const legacy = await prisma.project.create({
      data: { name: 'legacy', ownerSessionId: owner.id },
    });
    const orphan = await prisma.project.create({ data: { name: 'no owner' } });
    // A project whose owner already has a grant must keep exactly that grant.
    const current = await sessionAndProject();

    await prisma.$executeRawUnsafe(backfill);
    await prisma.$executeRawUnsafe(backfill); // a second run changes nothing

    const grants = await prisma.projectSessionAccess.findMany({
      where: { projectId: { in: [legacy.id, orphan.id, current.project.id] } },
      select: { projectId: true, sessionId: true, grantedVia: true },
    });
    expect(grants).toHaveLength(2);
    expect(grants).toContainEqual({
      projectId: legacy.id,
      sessionId: owner.id,
      grantedVia: 'CREATOR',
    });
    expect(grants.filter((g) => g.projectId === current.project.id)).toHaveLength(1);
    expect(grants.some((g) => g.projectId === orphan.id)).toBe(false);
  });

  it('S7-09: the unique index the API maps to UPLOAD_ALREADY_USED exists under that name', async () => {
    const rows = await prisma.$queryRaw<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes WHERE indexname = 'requirements_uploaded_file_id_project_id_key'`;
    expect(rows).toHaveLength(1);
  });
});

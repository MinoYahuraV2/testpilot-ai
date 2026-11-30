import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { Prisma, PrismaClient } from '../../src/generated/prisma/client.js';

/**
 * Schema integration tests: constraints, partial indexes, delete rules and
 * soft-delete semantics from docs/DATABASE_DESIGN.md, run against a real Postgres.
 */

let prisma: PrismaClient;

beforeAll(async () => {
  prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: inject('testDatabaseUrl') }),
  });
  await prisma.$connect();
});

afterAll(async () => {
  await prisma?.$disconnect();
});

const hash = (seed: string) => seed.padEnd(64, '0').slice(0, 64);

async function createProject(name = 'Project') {
  return prisma.project.create({ data: { name } });
}

async function createRequirement(projectId: string) {
  return prisma.requirement.create({
    data: {
      projectId,
      title: 'Login',
      content: 'Users can log in with email and password.',
      contentHash: hash('req'),
      sourceType: 'MANUAL',
    },
  });
}

async function createGeneration(
  projectId: string,
  requirementId: string | null,
  status: 'PENDING' | 'PROCESSING' | 'REVIEW_REQUIRED' | 'COMPLETED' | 'FAILED' = 'REVIEW_REQUIRED',
) {
  return prisma.generation.create({
    data: {
      projectId,
      requirementId,
      status,
      outputLanguage: 'EN',
      provider: 'test',
      modelName: 'test-model',
      promptVersion: 'p1',
      rulesVersion: 'r1',
      requirementSnapshot: 'snapshot',
      requirementHash: hash('snap'),
    },
  });
}

async function createTestCase(projectId: string, generationId: string, code: string) {
  return prisma.testCase.create({
    data: {
      projectId,
      generationId,
      testCaseCode: code,
      title: `Case ${code}`,
      testType: 'POSITIVE',
      priority: 'HIGH',
      expectedResult: 'User is logged in',
      steps: { create: [{ stepNumber: 1, action: 'Submit valid credentials' }] },
    },
  });
}

/** Postgres error code carried by a Prisma driver-adapter error, if any. */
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

// Prisma maps: P2002 unique, P2003 FK, P2004/23514 check. Accept raw PG codes too.
const UNIQUE = ['P2002', '23505'];
const FK = ['P2003', '23503', '23001'];
const CHECK = ['P2004', '23514'];

describe('projects', () => {
  it('defaults output_language to EN and sequences to 0', async () => {
    const project = await createProject();
    expect(project.outputLanguage).toBe('EN');
    expect(project.testCaseSeq).toBe(0);
    expect(project.requirementSeq).toBe(0);
  });

  it('issues distinct sequential test case numbers under concurrency', async () => {
    const project = await createProject();
    const results = await Promise.all(
      Array.from(
        { length: 10 },
        () =>
          prisma.$queryRaw<{ test_case_seq: number }[]>`
          UPDATE projects SET test_case_seq = test_case_seq + 1
          WHERE id = ${project.id}::uuid RETURNING test_case_seq`,
      ),
    );
    const numbers = results.map((rows) => rows[0]!.test_case_seq).sort((a, b) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('rejects negative sequences', async () => {
    const project = await createProject();
    await expectDbError(
      prisma.project.update({ where: { id: project.id }, data: { testCaseSeq: -1 } }),
      CHECK,
    );
  });

  it('keeps projects when their owner session is deleted (owner set to NULL)', async () => {
    const session = await prisma.anonymousSession.create({ data: { tokenHash: hash('s1') } });
    const project = await prisma.project.create({
      data: { name: 'Owned', ownerSessionId: session.id },
    });
    await prisma.anonymousSession.delete({ where: { id: session.id } });
    const reloaded = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(reloaded.ownerSessionId).toBeNull();
  });
});

describe('test case codes', () => {
  it('are unique per project but may repeat across projects', async () => {
    const a = await createProject('A');
    const b = await createProject('B');
    const genA = await createGeneration(a.id, (await createRequirement(a.id)).id);
    const genB = await createGeneration(b.id, (await createRequirement(b.id)).id);

    await createTestCase(a.id, genA.id, 'TC-0001');
    await createTestCase(b.id, genB.id, 'TC-0001');
    await expectDbError(createTestCase(a.id, genA.id, 'TC-0001'), UNIQUE);
  });

  it('stay reserved after a case is soft-deleted (codes are never reused)', async () => {
    const project = await createProject();
    const gen = await createGeneration(project.id, (await createRequirement(project.id)).id);
    const tc = await createTestCase(project.id, gen.id, 'TC-0001');
    await prisma.testCase.update({
      where: { id: tc.id },
      data: { deletedAt: new Date(), deletionReason: 'USER_DELETED' },
    });
    await expectDbError(createTestCase(project.id, gen.id, 'TC-0001'), UNIQUE);
  });
});

describe('generations', () => {
  it('allow only one active (PENDING/PROCESSING) generation per requirement', async () => {
    const project = await createProject();
    const req = await createRequirement(project.id);
    const first = await createGeneration(project.id, req.id, 'PENDING');

    await expectDbError(createGeneration(project.id, req.id, 'PROCESSING'), UNIQUE);

    await prisma.generation.update({ where: { id: first.id }, data: { status: 'COMPLETED' } });
    await expect(createGeneration(project.id, req.id, 'PENDING')).resolves.toBeDefined();
  });

  it('do not limit active generations across different requirements', async () => {
    const project = await createProject();
    await createGeneration(project.id, (await createRequirement(project.id)).id, 'PENDING');
    await expect(
      createGeneration(project.id, (await createRequirement(project.id)).id, 'PENDING'),
    ).resolves.toBeDefined();
  });

  it('survive requirement deletion (requirement_id set to NULL, snapshot kept)', async () => {
    const project = await createProject();
    const req = await createRequirement(project.id);
    const gen = await createGeneration(project.id, req.id);
    await prisma.requirement.delete({ where: { id: req.id } });
    const reloaded = await prisma.generation.findUniqueOrThrow({ where: { id: gen.id } });
    expect(reloaded.requirementId).toBeNull();
    expect(reloaded.requirementSnapshot).toBe('snapshot');
  });

  it('cannot be deleted while test cases reference them', async () => {
    const project = await createProject();
    const gen = await createGeneration(project.id, (await createRequirement(project.id)).id);
    await createTestCase(project.id, gen.id, 'TC-0001');
    await expectDbError(prisma.generation.delete({ where: { id: gen.id } }), FK);
  });

  it('link regenerations to the generation they regenerate', async () => {
    const project = await createProject();
    const req = await createRequirement(project.id);
    const first = await createGeneration(project.id, req.id, 'COMPLETED');
    const second = await prisma.generation.create({
      data: {
        projectId: project.id,
        requirementId: req.id,
        regeneratedFromId: first.id,
        outputLanguage: 'TH',
        provider: 'test',
        modelName: 'm',
        promptVersion: 'p1',
        rulesVersion: 'r1',
        requirementSnapshot: 's',
        requirementHash: hash('h'),
      },
      include: { regeneratedFrom: true },
    });
    expect(second.regeneratedFrom?.id).toBe(first.id);
    expect(second.outputLanguage).toBe('TH');
  });
});

describe('test case soft delete and supersede', () => {
  it('supersedes drafts by marking them, keeping the rows', async () => {
    const project = await createProject();
    const req = await createRequirement(project.id);
    const oldGen = await createGeneration(project.id, req.id, 'REVIEW_REQUIRED');
    const draft = await createTestCase(project.id, oldGen.id, 'TC-0001');
    const newGen = await createGeneration(project.id, req.id, 'PROCESSING');

    await prisma.testCase.update({
      where: { id: draft.id },
      data: {
        deletedAt: new Date(),
        deletionReason: 'SUPERSEDED',
        supersededByGenerationId: newGen.id,
      },
    });

    const row = await prisma.testCase.findUniqueOrThrow({
      where: { id: draft.id },
      include: { steps: true, supersededBy: true },
    });
    expect(row.supersededBy?.id).toBe(newGen.id);
    expect(row.steps).toHaveLength(1);
    const live = await prisma.testCase.count({
      where: { projectId: project.id, deletedAt: null },
    });
    expect(live).toBe(0);
  });

  it('rejects inconsistent soft-delete states', async () => {
    const project = await createProject();
    const gen = await createGeneration(project.id, (await createRequirement(project.id)).id);
    const tc = await createTestCase(project.id, gen.id, 'TC-0001');
    const update = (data: Prisma.TestCaseUncheckedUpdateInput) =>
      prisma.testCase.update({ where: { id: tc.id }, data });

    await expectDbError(update({ deletedAt: new Date() }), CHECK);
    await expectDbError(update({ deletedAt: new Date(), deletionReason: 'SUPERSEDED' }), CHECK);
    await expectDbError(
      update({
        deletedAt: new Date(),
        deletionReason: 'USER_DELETED',
        supersededByGenerationId: gen.id,
      }),
      CHECK,
    );
    await expectDbError(update({ deletionReason: 'USER_DELETED' }), CHECK);
  });

  it('requires approved_at exactly when status is APPROVED', async () => {
    const project = await createProject();
    const gen = await createGeneration(project.id, (await createRequirement(project.id)).id);
    const tc = await createTestCase(project.id, gen.id, 'TC-0001');

    await expectDbError(
      prisma.testCase.update({ where: { id: tc.id }, data: { status: 'APPROVED' } }),
      CHECK,
    );
    await expectDbError(
      prisma.testCase.update({ where: { id: tc.id }, data: { approvedAt: new Date() } }),
      CHECK,
    );
    await expect(
      prisma.testCase.update({
        where: { id: tc.id },
        data: { status: 'APPROVED', approvedAt: new Date() },
      }),
    ).resolves.toMatchObject({ status: 'APPROVED' });
  });
});

describe('test steps', () => {
  it('require step_number >= 1 and unique per test case', async () => {
    const project = await createProject();
    const gen = await createGeneration(project.id, (await createRequirement(project.id)).id);
    const tc = await createTestCase(project.id, gen.id, 'TC-0001');

    await expectDbError(
      prisma.testStep.create({ data: { testCaseId: tc.id, stepNumber: 0, action: 'x' } }),
      CHECK,
    );
    await expectDbError(
      prisma.testStep.create({ data: { testCaseId: tc.id, stepNumber: 1, action: 'dup' } }),
      UNIQUE,
    );
  });
});

describe('requirement items', () => {
  it('have project-unique codes', async () => {
    const project = await createProject();
    const req = await createRequirement(project.id);
    await prisma.requirementItem.create({
      data: {
        projectId: project.id,
        requirementId: req.id,
        code: 'REQ-001',
        content: 'a',
        orderIndex: 0,
      },
    });
    await expectDbError(
      prisma.requirementItem.create({
        data: {
          projectId: project.id,
          requirementId: req.id,
          code: 'REQ-001',
          content: 'b',
          orderIndex: 1,
        },
      }),
      UNIQUE,
    );
  });
});

describe('project deletion', () => {
  it('cascades to every project-owned row, including test cases and steps', async () => {
    const project = await createProject();
    const req = await createRequirement(project.id);
    await prisma.requirementItem.create({
      data: {
        projectId: project.id,
        requirementId: req.id,
        code: 'REQ-001',
        content: 'a',
        orderIndex: 0,
      },
    });
    const gen = await createGeneration(project.id, req.id);
    const tc = await createTestCase(project.id, gen.id, 'TC-0001');
    await prisma.projectAccessToken.create({
      data: { projectId: project.id, tokenHash: hash('pat') },
    });
    await prisma.uploadedFile.create({
      data: {
        projectId: project.id,
        originalFilename: 'r.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        sha256: hash('f'),
        storageKey: `uploads/${project.id}/r.pdf`,
      },
    });
    await prisma.exportHistory.create({ data: { projectId: project.id, format: 'CSV' } });

    await prisma.project.delete({ where: { id: project.id } });

    const where = { projectId: project.id };
    expect(await prisma.requirement.count({ where })).toBe(0);
    expect(await prisma.requirementItem.count({ where })).toBe(0);
    expect(await prisma.generation.count({ where })).toBe(0);
    expect(await prisma.testCase.count({ where })).toBe(0);
    expect(await prisma.testStep.count({ where: { testCaseId: tc.id } })).toBe(0);
    expect(await prisma.projectAccessToken.count({ where })).toBe(0);
    expect(await prisma.uploadedFile.count({ where })).toBe(0);
    expect(await prisma.exportHistory.count({ where })).toBe(0);
  });
});

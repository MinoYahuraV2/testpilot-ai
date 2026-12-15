import { randomBytes } from 'node:crypto';
import { stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CleanupModule } from '../../src/cleanup/maintenance.module.js';
import { CleanupService } from '../../src/cleanup/cleanup.service.js';
import { AppConfigModule } from '../../src/config/config.module.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { STORAGE, StorageModule } from '../../src/storage/storage.module.js';
import { LocalStorageProvider, uploadKey } from '../../src/storage/storage.provider.js';
import { createTestApp } from '../support/app.js';
import { as, newSession } from '../support/session.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const hex = () => randomBytes(32).toString('hex');

describe('cleanup job and file deletion', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: LocalStorageProvider;
  let cleanup: CleanupService;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    prisma = app.get(PrismaService);
    storage = app.get(STORAGE);
    const worker = await Test.createTestingModule({
      imports: [AppConfigModule, PrismaModule, StorageModule, CleanupModule],
    }).compile();
    cleanup = worker.get(CleanupService);
  });
  afterAll(async () => {
    await app?.close();
  });

  async function projectFor(cookieSession: Awaited<ReturnType<typeof newSession>>) {
    return (await as(app, cookieSession).post('/api/projects').send({ name: 'P' }).expect(201)).body
      .data.project.id as string;
  }

  async function storedUpload(
    projectId: string,
    data: Partial<{ retainUntil: Date; createdAt: Date }> = {},
  ) {
    const storageKey = uploadKey(projectId);
    await storage.put(storageKey, Buffer.from('file'));
    const file = await prisma.uploadedFile.create({
      data: {
        projectId,
        originalFilename: 'r.txt',
        mimeType: 'text/plain',
        sizeBytes: 4,
        sha256: hex(),
        storageKey,
        retainUntil: data.retainUntil ?? new Date(Date.now() + 30 * DAY),
        ...(data.createdAt ? { createdAt: data.createdAt } : {}),
      },
    });
    return file;
  }

  async function attach(projectId: string, uploadedFileId: string) {
    return prisma.requirement.create({
      data: {
        projectId,
        uploadedFileId,
        title: 'r',
        content: 'c',
        contentHash: hex(),
        sourceType: 'TXT',
      },
    });
  }

  it('deleting a project removes its stored files immediately (AC4)', async () => {
    const session = await newSession(app);
    const projectId = await projectFor(session);
    const file = await storedUpload(projectId);
    await attach(projectId, file.id);
    expect(await storage.exists(file.storageKey)).toBe(true);

    await as(app, session).delete(`/api/projects/${projectId}`).expect(204);
    expect(await storage.exists(file.storageKey)).toBe(false);
    expect(await prisma.uploadedFile.count({ where: { id: file.id } })).toBe(0);
  });

  it('applies every retention rule in one run', async () => {
    const session = await newSession(app);
    const projectId = await projectFor(session);
    const now = new Date();

    const expired = await storedUpload(projectId, { retainUntil: new Date(now.getTime() - 1000) });
    const expiredReq = await attach(projectId, expired.id);
    const fresh = await storedUpload(projectId);
    await attach(projectId, fresh.id);
    const unattachedOld = await storedUpload(projectId, {
      createdAt: new Date(now.getTime() - 25 * HOUR),
    });
    const unattachedNew = await storedUpload(projectId, {
      createdAt: new Date(now.getTime() - 1 * HOUR),
    });

    const orphanKey = uploadKey(projectId);
    await storage.put(orphanKey, Buffer.from('orphan'));
    const old = new Date(now.getTime() - 2 * HOUR);
    await utimes(join(storage.root, ...orphanKey.split('/')), old, old);
    const youngOrphanKey = uploadKey(projectId);
    await storage.put(youngOrphanKey, Buffer.from('in flight'));

    const deadSession = await prisma.anonymousSession.create({
      data: { tokenHash: hex(), expiresAt: new Date(now.getTime() - 31 * DAY) },
    });
    const recentlyExpired = await prisma.anonymousSession.create({
      data: { tokenHash: hex(), expiresAt: new Date(now.getTime() - 1 * DAY) },
    });

    const staleTmp = join(storage.root, 'projects', projectId, 'uploads', 'crashed.0000.tmp');
    await writeFile(staleTmp, 'partial');
    await utimes(staleTmp, old, old);

    const report = await cleanup.run(now);
    expect(report.expiredUploads).toBeGreaterThanOrEqual(1);
    expect(report.unattachedUploads).toBeGreaterThanOrEqual(1);
    expect(report.orphanFiles).toBeGreaterThanOrEqual(1);
    expect(report.expiredSessions).toBeGreaterThanOrEqual(1);
    expect(report.staleTempFiles).toBeGreaterThanOrEqual(1);
    await expect(stat(staleTmp)).rejects.toThrow();

    // 30-day retention: bytes gone, row kept and marked, requirement kept.
    expect(await storage.exists(expired.storageKey)).toBe(false);
    expect(
      (await prisma.uploadedFile.findUniqueOrThrow({ where: { id: expired.id } })).deletedAt,
    ).not.toBeNull();
    expect(await prisma.requirement.count({ where: { id: expiredReq.id } })).toBe(1);
    expect(await storage.exists(fresh.storageKey)).toBe(true);

    // Unattached after 24 h: bytes and row gone; younger ones kept.
    expect(await storage.exists(unattachedOld.storageKey)).toBe(false);
    expect(await prisma.uploadedFile.count({ where: { id: unattachedOld.id } })).toBe(0);
    expect(await storage.exists(unattachedNew.storageKey)).toBe(true);

    // Orphans older than the grace period are deleted.
    expect(await storage.exists(orphanKey)).toBe(false);
    expect(await storage.exists(youngOrphanKey)).toBe(true);

    // Sessions: only those expired more than 30 days ago.
    expect(await prisma.anonymousSession.count({ where: { id: deadSession.id } })).toBe(0);
    expect(await prisma.anonymousSession.count({ where: { id: recentlyExpired.id } })).toBe(1);

    // Running again changes nothing for these rows.
    const second = await cleanup.run(now);
    expect(second.orphanFiles).toBe(0);
  });
});

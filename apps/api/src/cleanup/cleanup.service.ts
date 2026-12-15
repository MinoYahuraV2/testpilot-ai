import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { STORAGE } from '../storage/storage.module.js';
import type { StorageProvider } from '../storage/storage.provider.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Files younger than this are never treated as orphans (an upload may be in flight). */
const ORPHAN_GRACE_MS = HOUR;
const BATCH = 500;

export interface CleanupReport {
  expiredUploads: number;
  unattachedUploads: number;
  expiredExports: number;
  expiredSessions: number;
  orphanFiles: number;
  staleTempFiles: number;
}

/**
 * Daily retention job (ADR-0022), run by the worker:
 * 1. uploaded files past retain_until (30 days): bytes deleted, row kept with deleted_at
 * 2. uploads never attached to a requirement after 24 h: bytes and row deleted
 * 3. export files past expires_at (7 days): bytes deleted
 * 4. sessions expired or revoked more than 30 days ago: deleted (access rows cascade)
 * 5. stored files with no database row (e.g. a failed delete): deleted
 * 6. incomplete writes (temp files) older than 1 h, e.g. after a crash: deleted
 */
@Injectable()
export class CleanupService {
  private readonly logger = new Logger(CleanupService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  async run(now = new Date()): Promise<CleanupReport> {
    const report: CleanupReport = {
      expiredUploads: await this.expiredUploads(now),
      unattachedUploads: await this.unattachedUploads(now),
      expiredExports: await this.expiredExports(now),
      expiredSessions: await this.expiredSessions(now),
      orphanFiles: await this.orphanFiles(now),
      staleTempFiles: await this.storage.sweepIncomplete(new Date(now.getTime() - ORPHAN_GRACE_MS)),
    };
    this.logger.log(`Cleanup finished ${JSON.stringify(report)}`);
    return report;
  }

  /** Marks the row deleted first (only if still live), then removes the bytes. */
  private async expiredUploads(now: Date): Promise<number> {
    let total = 0;
    for (;;) {
      const files = await this.prisma.uploadedFile.findMany({
        where: { retainUntil: { lt: now }, deletedAt: null },
        select: { id: true, storageKey: true },
        take: BATCH,
      });
      if (files.length === 0) return total;
      for (const file of files) {
        const claimed = await this.prisma.uploadedFile.updateMany({
          where: { id: file.id, deletedAt: null },
          data: { deletedAt: now },
        });
        if (claimed.count === 1) await this.storage.delete(file.storageKey);
      }
      total += files.length;
    }
  }

  /**
   * Deletes the row only if no requirement uses it, in one statement, and only then the
   * bytes (review finding M3). Attaching locks the row (FOR UPDATE) and the composite FK
   * blocks deleting a referenced row, so a concurrent attach either wins (the delete
   * removes nothing or fails) or finds the upload gone (404).
   */
  async unattachedUploads(now: Date): Promise<number> {
    const hours = this.config.get('RETENTION_UNATTACHED_UPLOAD_HOURS', { infer: true });
    const cutoff = new Date(now.getTime() - hours * HOUR);
    let total = 0;
    const skipped = new Set<string>();
    for (;;) {
      const files = await this.prisma.uploadedFile.findMany({
        where: {
          requirement: { is: null },
          createdAt: { lt: cutoff },
          id: { notIn: [...skipped] },
        },
        select: { id: true, storageKey: true },
        take: BATCH,
      });
      if (files.length === 0) return total;
      for (const file of files) {
        const deleted = await this.prisma.$executeRaw`
          DELETE FROM uploaded_files f
          WHERE f.id = ${file.id}::uuid
            AND NOT EXISTS (SELECT 1 FROM requirements r WHERE r.uploaded_file_id = f.id)`.catch(
          () => 0, // attached concurrently (FK): keep it
        );
        if (deleted === 1) {
          await this.storage.delete(file.storageKey);
          total++;
        } else {
          skipped.add(file.id);
        }
      }
    }
  }
  private async expiredExports(now: Date): Promise<number> {
    let total = 0;
    for (;;) {
      const exports = await this.prisma.exportHistory.findMany({
        where: { expiresAt: { lt: now }, storageKey: { not: null } },
        select: { id: true, storageKey: true },
        take: BATCH,
      });
      if (exports.length === 0) return total;
      for (const row of exports) {
        await this.storage.delete(row.storageKey!);
        await this.prisma.exportHistory.update({
          where: { id: row.id },
          data: { storageKey: null },
        });
      }
      total += exports.length;
    }
  }

  private async expiredSessions(now: Date): Promise<number> {
    const days = this.config.get('RETENTION_EXPIRED_SESSION_DAYS', { infer: true });
    const cutoff = new Date(now.getTime() - days * DAY);
    const result = await this.prisma.anonymousSession.deleteMany({
      where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] },
    });
    return result.count;
  }

  private async orphanFiles(now: Date): Promise<number> {
    let removed = 0;
    let batch: string[] = [];
    const flush = async () => {
      if (batch.length === 0) return;
      const [uploads, exports] = await Promise.all([
        this.prisma.uploadedFile.findMany({
          where: { storageKey: { in: batch }, deletedAt: null },
          select: { storageKey: true },
        }),
        this.prisma.exportHistory.findMany({
          where: { storageKey: { in: batch } },
          select: { storageKey: true },
        }),
      ]);
      const known = new Set([...uploads, ...exports].map((row) => row.storageKey));
      for (const key of batch) {
        if (!known.has(key)) {
          await this.storage.delete(key);
          removed++;
        }
      }
      batch = [];
    };
    for await (const file of this.storage.list('projects')) {
      if (now.getTime() - file.modifiedAt.getTime() < ORPHAN_GRACE_MS) continue;
      batch.push(file.key);
      if (batch.length >= BATCH) await flush();
    }
    await flush();
    return removed;
  }
}

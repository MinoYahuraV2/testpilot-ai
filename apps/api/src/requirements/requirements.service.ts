import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  charCount,
  type createRequirementSchema,
  MAX_ITEMS_PER_REQUIREMENT,
  type PreviewItem,
  type PreviewResponse,
  type Requirement,
  type RequirementSummary,
  type UploadResponse,
  type updateRequirementSchema,
} from '@testpilot/api-contract';
import type { z } from 'zod';
import { AiEngineClient, type EngineItem } from '../ai-engine/ai-engine.client.js';
import { AppError } from '../common/app-error.js';
import { isUniqueViolationOn } from '../common/prisma-errors.js';
import type { Env } from '../config/env.js';
import { Prisma, type SourceType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ProjectAccessService } from '../projects/project-access.service.js';
import { STORAGE, StorageCleaner } from '../storage/storage.module.js';
import { type StorageProvider, uploadKey } from '../storage/storage.provider.js';
import {
  assertContentMatches,
  kindFromMime,
  kindFromName,
  MIME_TYPES,
  SOURCE_TYPES,
  baseFileName,
  safeFileName,
} from './file-type.js';

type CreateInput = z.output<typeof createRequirementSchema>;
type UpdateInput = z.output<typeof updateRequirementSchema>;
type Tx = Prisma.TransactionClient;

const DAY = 86_400_000;
/** One upload = one requirement (ADR-0020); see the review-fixes migration. */
export const UPLOAD_UNIQUE_INDEX = 'requirements_uploaded_file_id_project_id_key';
const ACTIVE_GENERATION = ['PENDING', 'PROCESSING'] as const;

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export const formatRequirementCode = (n: number) => `REQ-${String(n).padStart(3, '0')}`;

const summarySelect = {
  id: true,
  projectId: true,
  title: true,
  sourceType: true,
  createdAt: true,
  updatedAt: true,
  uploadedFile: {
    select: { originalFilename: true, sizeBytes: true, pageCount: true, deletedAt: true },
  },
  _count: { select: { items: { where: { deletedAt: null } } } },
} satisfies Prisma.RequirementSelect;

type SummaryRow = Prisma.RequirementGetPayload<{ select: typeof summarySelect }>;

/**
 * Requirements and their items (ADR-0018, ADR-0019, ADR-0020). Every method checks
 * project access first; text is normalized by the AI engine before it is stored or counted.
 */
@Injectable()
export class RequirementsService {
  private readonly logger = new Logger(RequirementsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(ProjectAccessService) private readonly access: ProjectAccessService,
    @Inject(AiEngineClient) private readonly engine: AiEngineClient,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    @Inject(StorageCleaner) private readonly cleaner: StorageCleaner,
  ) {}

  // ------------------------------------------------------------------ preview / upload

  async preview(sessionId: string, projectId: string, text: string): Promise<PreviewResponse> {
    await this.access.assertProject(sessionId, projectId);
    const result = await this.engine.split(text, 'manual');
    const count = charCount(result.text);
    this.assertLength(count, 'MANUAL');
    const items = result.items.map(toPreviewItem);
    return { text: result.text, charCount: count, items, warnings: this.warnings(items, count) };
  }

  async upload(
    sessionId: string,
    projectId: string,
    file: Express.Multer.File | undefined,
  ): Promise<UploadResponse> {
    await this.access.assertProject(sessionId, projectId);
    if (!file) throw new AppError(400, 'FILE_REQUIRED', 'Choose a PDF, DOCX or TXT file to upload');
    // Type from the full original name; only the display name is shortened (S7-10).
    const kind = kindFromName(baseFileName(file.originalname));
    const fileName = safeFileName(file.originalname);
    assertContentMatches(kind, file.buffer);

    const extracted = await this.engine.extract(
      file.buffer,
      kind,
      this.config.get('LIMIT_UPLOAD_MAX_PAGES', { infer: true }),
    );
    const count = charCount(extracted.text);
    this.assertLength(count, SOURCE_TYPES[kind]);

    const storageKey = uploadKey(projectId);
    await this.storage.put(storageKey, file.buffer);
    let row: { id: string };
    try {
      row = await this.prisma.$transaction(async (tx) => {
        // Authorize and write under the project lock (review finding H3).
        await this.access.lockProject(tx, sessionId, projectId);
        return tx.uploadedFile.create({
          data: {
            projectId,
            originalFilename: fileName,
            mimeType: MIME_TYPES[kind],
            sizeBytes: file.size,
            pageCount: extracted.page_count,
            sha256: sha256(file.buffer),
            storageKey,
            retainUntil: new Date(
              Date.now() + this.config.get('RETENTION_UPLOAD_DAYS', { infer: true }) * DAY,
            ),
          },
          select: { id: true },
        });
      });
    } catch (error) {
      await this.cleaner.deleteFiles([storageKey]);
      throw error;
    }

    const items = extracted.items.map(toPreviewItem);
    return {
      uploadedFileId: row.id,
      fileName,
      sourceType: SOURCE_TYPES[kind],
      pageCount: extracted.page_count,
      sizeBytes: file.size,
      text: extracted.text,
      charCount: count,
      items,
      warnings: this.warnings(items, count),
    };
  }

  // ------------------------------------------------------------------ CRUD

  async list(sessionId: string, projectId: string): Promise<RequirementSummary[]> {
    // Session membership is part of the read itself (S7-06). An empty result is told
    // apart from "no access" afterwards, so the 404 stays identical to a missing project.
    const rows = await this.prisma.requirement.findMany({
      where: { projectId, project: { sessionAccess: { some: { sessionId } } } },
      orderBy: { createdAt: 'desc' },
      select: summarySelect,
    });
    if (rows.length === 0) await this.access.assertProject(sessionId, projectId);
    const lengths = await this.lengths(rows.map((row) => row.id));
    return rows.map((row) => toSummary(row, lengths.get(row.id) ?? 0));
  }

  async get(sessionId: string, requirementId: string): Promise<Requirement> {
    return this.load(requirementId, sessionId);
  }

  async create(sessionId: string, projectId: string, input: CreateInput): Promise<Requirement> {
    await this.access.assertProject(sessionId, projectId);
    const { content, items } = await this.normalizeInput(input.content, input.items);
    this.assertLength(charCount(content), input.sourceType);
    this.assertItemsBudget(items, input.sourceType);

    const id = await this.prisma
      .$transaction(async (tx) => {
        await this.access.lockProject(tx, sessionId, projectId);
        if (input.uploadedFileId) await this.claimUpload(tx, projectId, input);
        const first = await this.reserveCodes(tx, projectId, items.length);
        const requirement = await tx.requirement.create({
          data: {
            projectId,
            uploadedFileId: input.uploadedFileId ?? null,
            title: input.title,
            content,
            contentHash: sha256(content),
            sourceType: input.sourceType,
          },
          select: { id: true },
        });
        await tx.requirementItem.createMany({
          data: items.map((item, index) => ({
            projectId,
            requirementId: requirement.id,
            code: formatRequirementCode(first + index),
            content: item.content,
            heading: item.heading,
            sourcePage: item.sourcePage,
            orderIndex: index,
          })),
        });
        return requirement.id;
      })
      .catch((error: unknown) => {
        // Two requests saving the same upload at once: the unique index decides.
        // Only that unique index means "upload already used" (S7-09).
        if (isUniqueViolationOn(error, UPLOAD_UNIQUE_INDEX)) {
          throw new AppError(
            409,
            'UPLOAD_ALREADY_USED',
            'This upload is already used by a requirement',
          );
        }
        throw error;
      });
    return this.load(id);
  }

  async update(sessionId: string, requirementId: string, input: UpdateInput): Promise<Requirement> {
    const projectId = await this.access.assertRequirement(sessionId, requirementId);
    // Title-only edits need no text processing and work while the AI engine is down (S7-05).
    const normalized =
      input.content !== undefined || input.items !== undefined
        ? await this.normalizeInput(input.content, input.items)
        : { content: '', items: [] };

    await this.prisma.$transaction(async (tx) => {
      if ((await this.access.lockRequirement(tx, sessionId, requirementId)) !== projectId) {
        throw AppError.notFound('Requirement');
      }
      const current = await this.lockForChange(tx, requirementId);
      const data: Prisma.RequirementUpdateInput = {};
      if (input.title !== undefined) data.title = input.title;
      if (input.content !== undefined) {
        this.assertLength(charCount(normalized.content), current.sourceType);
        data.content = normalized.content;
        data.contentHash = sha256(normalized.content);
      }
      if (input.items) {
        this.assertItemsBudget(normalized.items, current.sourceType);
        await this.replaceItems(tx, projectId, requirementId, input.items, normalized.items);
      }
      // Always bump updated_at so clients see the change, even for item-only edits.
      await tx.requirement.update({
        where: { id: requirementId },
        data: { ...data, updatedAt: new Date() },
      });
    });
    return this.load(requirementId);
  }

  async remove(sessionId: string, requirementId: string): Promise<void> {
    await this.access.assertRequirement(sessionId, requirementId);
    const storageKey = await this.prisma.$transaction(async (tx) => {
      await this.access.lockRequirement(tx, sessionId, requirementId);
      await this.lockForChange(tx, requirementId);
      const requirement = await tx.requirement.findUniqueOrThrow({
        where: { id: requirementId },
        select: { uploadedFile: { select: { id: true, storageKey: true } } },
      });
      await tx.requirement.delete({ where: { id: requirementId } });
      if (requirement.uploadedFile) {
        await tx.uploadedFile.delete({ where: { id: requirement.uploadedFile.id } });
        return requirement.uploadedFile.storageKey;
      }
      return null;
    });
    if (storageKey) await this.cleaner.deleteFiles([storageKey]);
  }

  // ------------------------------------------------------------------ helpers

  private assertLength(count: number, sourceType: SourceType): void {
    const limit = this.textLimit(sourceType);
    if (count > limit) {
      throw new AppError(
        413,
        'TEXT_TOO_LONG',
        `The text has ${count.toLocaleString('en-US')} characters; the limit is ${limit.toLocaleString('en-US')}`,
        { limit, actual: count },
      );
    }
  }

  /**
   * The items are what generation reads, so their combined text has the same budget as
   * the requirement text: 50,000 characters for manual, 200,000 for uploads (S7-02).
   */
  private assertItemsBudget(items: { content: string }[], sourceType: SourceType): void {
    const total = items.reduce((sum, item) => sum + charCount(item.content), 0);
    const limit = this.textLimit(sourceType);
    if (total > limit) {
      throw new AppError(
        413,
        'TEXT_TOO_LONG',
        `The items have ${total.toLocaleString('en-US')} characters in total; the limit is ${limit.toLocaleString('en-US')}`,
        { limit, actual: total, field: 'items' },
      );
    }
  }

  private textLimit(sourceType: SourceType): number {
    return sourceType === 'MANUAL'
      ? this.config.get('LIMIT_MANUAL_TEXT_MAX_CHARS', { infer: true })
      : this.config.get('LIMIT_UPLOAD_TEXT_MAX_CHARS', { infer: true });
  }

  private warnings(items: PreviewItem[], count: number): PreviewResponse['warnings'] {
    const warnings: PreviewResponse['warnings'] = [];
    const perGeneration = this.config.get('LIMIT_REQUIREMENT_ITEMS_PER_GENERATION', {
      infer: true,
    });
    if (items.length > MAX_ITEMS_PER_REQUIREMENT) {
      warnings.push({
        code: 'TOO_MANY_ITEMS',
        message: `${items.length} items found; merge items so there are at most ${MAX_ITEMS_PER_REQUIREMENT} before saving`,
      });
    } else if (items.length > perGeneration) {
      warnings.push({
        code: 'ITEMS_OVER_GENERATION_LIMIT',
        message: `${items.length} items found; one generation covers at most ${perGeneration} items`,
      });
    }
    if (items.length === 1 && count > 2000) {
      warnings.push({
        code: 'NO_STRUCTURE_FOUND',
        message: 'No headings or lists were found, so the text is one item; consider splitting it',
      });
    }
    return warnings;
  }

  /** Normalizes content, item contents and headings in one AI engine call. */
  private async normalizeInput<T extends { content: string; heading?: string | null }>(
    content: string | undefined,
    items: T[] | undefined,
  ): Promise<{
    content: string;
    items: (T & { heading: string | null; sourcePage: number | null })[];
  }> {
    const texts = [
      content ?? '',
      ...(items ?? []).flatMap((item) => [item.content, item.heading ?? '']),
    ];
    const [normalizedContent, ...rest] = await this.engine.normalize(texts);
    const normalizedItems = (items ?? []).map((item, index) => ({
      ...item,
      content: rest[index * 2] ?? '',
      heading: rest[index * 2 + 1] || null,
      sourcePage: (item as { sourcePage?: number | null }).sourcePage ?? null,
    }));
    const empty = normalizedItems.findIndex((item) => item.content === '');
    if (empty !== -1) {
      throw new AppError(400, 'VALIDATION_FAILED', 'The request is invalid', [
        { path: `items.${empty}.content`, message: 'Item text is empty after clean-up' },
      ]);
    }
    if (content !== undefined && normalizedContent === '') {
      throw new AppError(400, 'VALIDATION_FAILED', 'The request is invalid', [
        { path: 'content', message: 'Text is empty after clean-up' },
      ]);
    }
    return { content: normalizedContent ?? '', items: normalizedItems } as never;
  }

  /** Reserves `count` consecutive REQ numbers for the project; returns the first. */
  private async reserveCodes(tx: Tx, projectId: string, count: number): Promise<number> {
    if (count === 0) return 0;
    const rows = await tx.$queryRaw<{ requirement_seq: number }[]>`
      UPDATE projects SET requirement_seq = requirement_seq + ${count}
      WHERE id = ${projectId}::uuid RETURNING requirement_seq`;
    return rows[0]!.requirement_seq - count + 1;
  }

  private async claimUpload(tx: Tx, projectId: string, input: CreateInput): Promise<void> {
    // Row lock: the cleanup job cannot delete the upload while it is being attached,
    // and an upload the job already deleted is not found (review finding M3).
    const rows = await tx.$queryRaw<{ mime_type: string; used: boolean }[]>`
      SELECT f.mime_type,
             EXISTS (SELECT 1 FROM requirements r WHERE r.uploaded_file_id = f.id) AS used
      FROM uploaded_files f
      WHERE f.id = ${input.uploadedFileId}::uuid AND f.project_id = ${projectId}::uuid
        AND f.deleted_at IS NULL
      FOR UPDATE OF f`;
    const file = rows[0] ? { mimeType: rows[0].mime_type, used: rows[0].used } : null;
    if (!file) throw AppError.notFound('Upload');
    if (file.used) {
      throw new AppError(
        409,
        'UPLOAD_ALREADY_USED',
        'This upload is already used by a requirement',
      );
    }
    const kind = kindFromMime(file.mimeType);
    if (!kind || SOURCE_TYPES[kind] !== input.sourceType) {
      throw new AppError(400, 'VALIDATION_FAILED', 'The request is invalid', [
        { path: 'sourceType', message: `The uploaded file is ${kind?.toUpperCase() ?? 'unknown'}` },
      ]);
    }
  }

  /** Row lock + rule "no edits while a generation for this requirement runs" (ADR-0018). */
  private async lockForChange(tx: Tx, requirementId: string): Promise<{ sourceType: SourceType }> {
    const rows = await tx.$queryRaw<{ source_type: SourceType }[]>`
      SELECT source_type FROM requirements WHERE id = ${requirementId}::uuid FOR UPDATE`;
    if (rows.length === 0) throw AppError.notFound('Requirement');
    const active = await tx.generation.count({
      where: { requirementId, status: { in: [...ACTIVE_GENERATION] } },
    });
    if (active > 0) {
      throw new AppError(
        409,
        'REQUIREMENT_LOCKED',
        'A generation for this requirement is running; try again when it has finished',
      );
    }
    return { sourceType: rows[0]!.source_type };
  }

  /**
   * Items sent with a code keep it; new items get new codes; live items left out are
   * soft-deleted, so their codes are never reused (ADR-0018).
   */
  private async replaceItems(
    tx: Tx,
    projectId: string,
    requirementId: string,
    input: { code?: string | undefined }[],
    normalized: { content: string; heading: string | null; sourcePage: number | null }[],
  ): Promise<void> {
    const live = await tx.requirementItem.findMany({
      where: { requirementId, deletedAt: null },
      select: { id: true, code: true },
    });
    const byCode = new Map(live.map((item) => [item.code, item.id]));
    for (const item of input) {
      if (item.code && !byCode.has(item.code)) {
        throw new AppError(
          400,
          'UNKNOWN_ITEM_CODE',
          `${item.code} is not an item of this requirement`,
          {
            code: item.code,
          },
        );
      }
    }
    const kept = new Set(input.flatMap((item) => (item.code ? [item.code] : [])));
    const removed = live.filter((item) => !kept.has(item.code)).map((item) => item.id);
    if (removed.length > 0) {
      await tx.requirementItem.updateMany({
        where: { id: { in: removed } },
        data: { deletedAt: new Date() },
      });
    }
    const newCount = input.filter((item) => !item.code).length;
    let next = await this.reserveCodes(tx, projectId, newCount);
    for (const [index, item] of input.entries()) {
      const values = normalized[index]!;
      if (item.code) {
        await tx.requirementItem.update({
          where: { id: byCode.get(item.code)! },
          data: { ...values, orderIndex: index },
        });
      } else {
        await tx.requirementItem.create({
          data: {
            projectId,
            requirementId,
            code: formatRequirementCode(next++),
            ...values,
            orderIndex: index,
          },
        });
      }
    }
  }

  private async lengths(ids: string[]): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<{ id: string; n: number }[]>`
      SELECT id::text AS id, char_length(content)::int AS n FROM requirements
      WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`;
    return new Map(rows.map((row) => [row.id, row.n]));
  }

  /**
   * Loads a requirement. With a session id, membership is part of the same query
   * (S7-06): foreign and missing requirements both give 404.
   */
  private async load(requirementId: string, sessionId?: string): Promise<Requirement> {
    const row = await this.prisma.requirement.findFirst({
      where: {
        id: requirementId,
        ...(sessionId ? { project: { sessionAccess: { some: { sessionId } } } } : {}),
      },
      select: {
        ...summarySelect,
        content: true,
        items: {
          where: { deletedAt: null },
          orderBy: { orderIndex: 'asc' },
          select: { code: true, content: true, heading: true, sourcePage: true, orderIndex: true },
        },
        _count: {
          select: {
            items: { where: { deletedAt: null } },
            generations: { where: { status: { in: [...ACTIVE_GENERATION] } } },
          },
        },
      },
    });
    if (!row) throw AppError.notFound('Requirement');
    return {
      ...toSummary(row, charCount(row.content)),
      content: row.content,
      items: row.items,
      locked: row._count.generations > 0,
    };
  }
}

function toPreviewItem(item: EngineItem): PreviewItem {
  return { content: item.content, heading: item.heading, sourcePage: item.source_page };
}

function toSummary(row: SummaryRow, length: number): RequirementSummary {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    sourceType: row.sourceType,
    itemCount: row._count.items,
    charCount: length,
    file: row.uploadedFile
      ? {
          fileName: row.uploadedFile.originalFilename,
          sizeBytes: row.uploadedFile.sizeBytes,
          pageCount: row.uploadedFile.pageCount,
          available: row.uploadedFile.deletedAt === null,
        }
      : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

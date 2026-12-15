import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { STORAGE } from '../../src/storage/storage.module.js';
import type { StorageProvider } from '../../src/storage/storage.provider.js';
import { createTestApp } from '../support/app.js';
import { expectedItems, expectedText, fixture, squash } from '../support/fixtures.js';
import { as, newSession, type TestSession } from '../support/session.js';

/**
 * Requirements API against the real AI engine (AI_ENGINE_URL, default localhost:8000).
 * Start it with: cd services/ai-engine && uv run uvicorn ai_engine.main:app --port 8000
 */

const MB10 = 10 * 1024 * 1024;

describe('requirements', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: StorageProvider;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    prisma = app.get(PrismaService);
    storage = app.get(STORAGE);
  });
  afterAll(async () => {
    await app?.close();
  });

  async function setup(): Promise<{ session: TestSession; projectId: string }> {
    const session = await newSession(app);
    const res = await as(app, session).post('/api/projects').send({ name: 'Reqs' }).expect(201);
    return { session, projectId: res.body.data.project.id };
  }

  const upload = (session: TestSession, projectId: string, data: Buffer, name: string) =>
    as(app, session).post(`/api/projects/${projectId}/uploads`).attach('file', data, name);

  const createManual = (
    session: TestSession,
    projectId: string,
    items: string[],
    title = 'Login',
  ) =>
    as(app, session)
      .post(`/api/projects/${projectId}/requirements`)
      .send({
        title,
        sourceType: 'MANUAL',
        content: items.map((item) => `- ${item}`).join('\n'),
        items: items.map((content) => ({ content })),
      });

  // ------------------------------------------------------------------ manual text

  describe('manual text preview and save', () => {
    it('normalizes and splits text without saving anything', async () => {
      const { session, projectId } = await setup();
      const res = await as(app, session)
        .post(`/api/projects/${projectId}/requirements/preview`)
        .send({ text: '1. Login\n1.1 ผู้ใช้กรอก\u0e19\u0e4d\u0e49\u0e32\r\n1.2 Lock after 5 tries' })
        .expect(200);
      expect(res.body.data.items).toEqual([
        { content: '1.1 ผู้ใช้กรอกน้ำ', heading: '1. Login', sourcePage: null },
        { content: '1.2 Lock after 5 tries', heading: '1. Login', sourcePage: null },
      ]);
      expect(res.body.data.text).not.toContain('\r');
      expect(await prisma.requirement.count({ where: { projectId } })).toBe(0);
    });

    it('accepts 50,000 characters and rejects 50,001 (AC5), counted in code points', async () => {
      const { session, projectId } = await setup();
      const url = `/api/projects/${projectId}/requirements/preview`;
      const ok = await as(app, session)
        .post(url)
        .send({ text: 'ก'.repeat(50_000) })
        .expect(200);
      expect(ok.body.data.charCount).toBe(50_000);
      expect(ok.body.data.warnings.map((w: { code: string }) => w.code)).toContain(
        'NO_STRUCTURE_FOUND',
      );

      const tooLong = await as(app, session)
        .post(url)
        .send({ text: 'ก'.repeat(50_001) })
        .expect(413);
      expect(tooLong.body.error).toMatchObject({
        code: 'TEXT_TOO_LONG',
        message: 'The text has 50,001 characters; the limit is 50,000',
        details: { limit: 50_000, actual: 50_001 },
      });

      // Characters outside the BMP count once (emoji = 2 UTF-16 units).
      await as(app, session)
        .post(url)
        .send({ text: '😀'.repeat(50_000) })
        .expect(200);

      // The same limit applies when saving.
      const save = await as(app, session)
        .post(`/api/projects/${projectId}/requirements`)
        .send({
          title: 't',
          sourceType: 'MANUAL',
          content: 'ก'.repeat(50_001),
          items: [{ content: 'x' }],
        })
        .expect(413);
      expect(save.body.error.code).toBe('TEXT_TOO_LONG');
    });

    it('rejects text that is empty after clean-up', async () => {
      const { session, projectId } = await setup();
      const res = await as(app, session)
        .post(`/api/projects/${projectId}/requirements/preview`)
        .send({ text: ' \u200b\n\t ' })
        .expect(422);
      expect(res.body.error.code).toBe('NO_EXTRACTABLE_TEXT');
    });

    it('saves a requirement with REQ codes in item order and returns it', async () => {
      const { session, projectId } = await setup();
      const res = await createManual(session, projectId, ['a', 'b', 'c']).expect(201);
      expect(res.body.data).toMatchObject({
        title: 'Login',
        sourceType: 'MANUAL',
        itemCount: 3,
        locked: false,
        file: null,
      });
      expect(res.body.data.items.map((i: { code: string }) => i.code)).toEqual([
        'REQ-001',
        'REQ-002',
        'REQ-003',
      ]);
      const list = await as(app, session)
        .get(`/api/projects/${projectId}/requirements`)
        .expect(200);
      expect(list.body.meta).toEqual({ total: 1 });
      // '- a\n- b\n- c'
      expect(list.body.data[0]).toMatchObject({ itemCount: 3, charCount: 11 });
      const project = await as(app, session).get(`/api/projects/${projectId}`).expect(200);
      expect(project.body.data.requirementCount).toBe(1);
    });

    it('gives 20 concurrent creates distinct, consecutive REQ codes (AC8)', async () => {
      const { session, projectId } = await setup();
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          createManual(session, projectId, [`item ${i}`, `other ${i}`]),
        ),
      );
      expect(results.map((r) => r.status)).toEqual(Array(20).fill(201));
      const codes = results
        .flatMap((r) => r.body.data.items.map((i: { code: string }) => i.code))
        .sort();
      expect(codes).toEqual(
        Array.from({ length: 40 }, (_, i) => `REQ-${String(i + 1).padStart(3, '0')}`),
      );
      // Each requirement holds a consecutive pair.
      for (const r of results) {
        const [a, b] = r.body.data.items.map((i: { code: string }) => Number(i.code.slice(4)));
        expect(b - a).toBe(1);
      }
    });

    it('keeps codes per project: another project starts at REQ-001', async () => {
      const first = await setup();
      await createManual(first.session, first.projectId, ['x']).expect(201);
      const second = await setup();
      const res = await createManual(second.session, second.projectId, ['y']).expect(201);
      expect(res.body.data.items[0].code).toBe('REQ-001');
    });
  });

  // ------------------------------------------------------------------ edits

  describe('editing', () => {
    it('keeps sent codes, gives new items new codes, soft-deletes omitted items (ADR-0018)', async () => {
      const { session, projectId } = await setup();
      const created = (await createManual(session, projectId, ['one', 'two', 'three']).expect(201))
        .body.data;
      const id = created.id;

      const res = await as(app, session)
        .patch(`/api/requirements/${id}`)
        .send({
          title: 'Login v2',
          items: [
            { content: 'new first' },
            { code: 'REQ-002', content: 'two, edited', heading: 'H' },
          ],
        })
        .expect(200);
      expect(res.body.data.title).toBe('Login v2');
      expect(res.body.data.items).toEqual([
        { code: 'REQ-004', content: 'new first', heading: null, sourcePage: null, orderIndex: 0 },
        { code: 'REQ-002', content: 'two, edited', heading: 'H', sourcePage: null, orderIndex: 1 },
      ]);

      const removed = await prisma.requirementItem.findMany({
        where: { requirementId: id, deletedAt: { not: null } },
        select: { code: true },
        orderBy: { code: 'asc' },
      });
      expect(removed.map((r) => r.code)).toEqual(['REQ-001', 'REQ-003']);

      // Removed codes are never handed out again, and cannot be sent back.
      const again = await as(app, session)
        .patch(`/api/requirements/${id}`)
        .send({ items: [{ code: 'REQ-002', content: 'two' }, { content: 'another' }] })
        .expect(200);
      expect(again.body.data.items.map((i: { code: string }) => i.code)).toEqual([
        'REQ-002',
        'REQ-005',
      ]);
      const stale = await as(app, session)
        .patch(`/api/requirements/${id}`)
        .send({ items: [{ code: 'REQ-001', content: 'back' }] })
        .expect(400);
      expect(stale.body.error).toMatchObject({
        code: 'UNKNOWN_ITEM_CODE',
        details: { code: 'REQ-001' },
      });
    });

    it('rejects duplicate codes and codes from another requirement', async () => {
      const { session, projectId } = await setup();
      const a = (await createManual(session, projectId, ['a']).expect(201)).body.data;
      const b = (await createManual(session, projectId, ['b']).expect(201)).body.data;
      await as(app, session)
        .patch(`/api/requirements/${a.id}`)
        .send({
          items: [
            { code: 'REQ-001', content: 'x' },
            { code: 'REQ-001', content: 'y' },
          ],
        })
        .expect(400);
      const foreign = await as(app, session)
        .patch(`/api/requirements/${a.id}`)
        .send({ items: [{ code: b.items[0].code, content: 'x' }] })
        .expect(400);
      expect(foreign.body.error.code).toBe('UNKNOWN_ITEM_CODE');
    });

    it('normalizes edited content and checks its length', async () => {
      const { session, projectId } = await setup();
      const { id } = (await createManual(session, projectId, ['a']).expect(201)).body.data;
      const res = await as(app, session)
        .patch(`/api/requirements/${id}`)
        .send({ content: 'x  \u0e15\u0e48\u0e4d\u0e32\r\n' })
        .expect(200);
      expect(res.body.data.content).toBe('x ต่ำ');
      await as(app, session)
        .patch(`/api/requirements/${id}`)
        .send({ content: 'a'.repeat(50_001) })
        .expect(413);
      await as(app, session)
        .patch(`/api/requirements/${id}`)
        .send({ items: [{ content: '\u200b' }] })
        .expect(400);
    });

    it('blocks edits and deletes while a generation is PENDING or PROCESSING', async () => {
      const { session, projectId } = await setup();
      const { id } = (await createManual(session, projectId, ['a']).expect(201)).body.data;
      const generation = await prisma.generation.create({
        data: {
          projectId,
          requirementId: id,
          status: 'PENDING',
          outputLanguage: 'EN',
          provider: 't',
          modelName: 'm',
          promptVersion: 'p',
          rulesVersion: 'r',
          requirementSnapshot: 's',
          requirementHash: 'h'.repeat(64),
        },
      });
      for (const status of ['PENDING', 'PROCESSING'] as const) {
        await prisma.generation.update({ where: { id: generation.id }, data: { status } });
        expect(
          (await as(app, session).get(`/api/requirements/${id}`).expect(200)).body.data.locked,
        ).toBe(true);
        const patch = await as(app, session)
          .patch(`/api/requirements/${id}`)
          .send({ title: 'x' })
          .expect(409);
        expect(patch.body.error.code).toBe('REQUIREMENT_LOCKED');
        await as(app, session).delete(`/api/requirements/${id}`).expect(409);
      }
      await prisma.generation.update({
        where: { id: generation.id },
        data: { status: 'REVIEW_REQUIRED' },
      });
      await as(app, session).patch(`/api/requirements/${id}`).send({ title: 'x' }).expect(200);
      await as(app, session).delete(`/api/requirements/${id}`).expect(204);
      // The generation stays, detached from the deleted requirement (history).
      expect(
        (await prisma.generation.findUniqueOrThrow({ where: { id: generation.id } })).requirementId,
      ).toBeNull();
    });
  });

  // ------------------------------------------------------------------ uploads

  describe('uploads', () => {
    it('extracts a Thai PDF exactly, previews items, and saves it with the file (AC7)', async () => {
      const { session, projectId } = await setup();
      const name = 'thai_libreoffice_noto.pdf';
      const res = await upload(session, projectId, fixture(name), 'ข้อกำหนด ระบบ.pdf').expect(201);
      const data = res.body.data;
      expect(data).toMatchObject({ fileName: 'ข้อกำหนด ระบบ.pdf', sourceType: 'PDF', pageCount: 1 });
      expect(squash(data.text)).toBe(squash(expectedText(name)));
      expect(data.items.map((i: { content: string }) => squash(i.content))).toEqual(
        expectedItems(name).map(squash),
      );

      const file = await prisma.uploadedFile.findUniqueOrThrow({
        where: { id: data.uploadedFileId },
      });
      expect(file.storageKey).toMatch(/^projects\/[0-9a-f-]{36}\/uploads\/[0-9a-f-]{36}$/);
      expect(await storage.exists(file.storageKey)).toBe(true);
      const retainDays = (file.retainUntil!.getTime() - file.createdAt.getTime()) / 86_400_000;
      expect(Math.round(retainDays)).toBe(30);

      const saved = await as(app, session)
        .post(`/api/projects/${projectId}/requirements`)
        .send({
          title: data.fileName,
          sourceType: 'PDF',
          content: data.text,
          uploadedFileId: data.uploadedFileId,
          items: data.items,
        })
        .expect(201);
      expect(saved.body.data.file).toMatchObject({
        fileName: 'ข้อกำหนด ระบบ.pdf',
        pageCount: 1,
        available: true,
      });
      expect(saved.body.data.items[0].sourcePage).toBe(1);

      // One upload = one requirement.
      const reuse = await as(app, session)
        .post(`/api/projects/${projectId}/requirements`)
        .send({
          title: 'again',
          sourceType: 'PDF',
          content: data.text,
          uploadedFileId: data.uploadedFileId,
          items: data.items,
        })
        .expect(409);
      expect(reuse.body.error.code).toBe('UPLOAD_ALREADY_USED');

      // Deleting the requirement deletes the stored file.
      await as(app, session).delete(`/api/requirements/${saved.body.data.id}`).expect(204);
      expect(await storage.exists(file.storageKey)).toBe(false);
    });

    it.each([
      ['thai_requirements.docx', 'DOCX'],
      ['mixed_th_en.docx', 'DOCX'],
      ['thai_word_sarabun.pdf', 'PDF'],
      ['thai_tis620.txt', 'TXT'],
    ])('extracts %s', async (name, sourceType) => {
      const { session, projectId } = await setup();
      const res = await upload(session, projectId, fixture(name), name).expect(201);
      expect(res.body.data.sourceType).toBe(sourceType);
      expect(squash(res.body.data.text)).toBe(squash(expectedText(name)));
      expect(res.body.data.items).toHaveLength(expectedItems(name).length);
      if (sourceType === 'DOCX') expect(res.body.data.pageCount).toBeNull(); // no page limit
    });

    it('rejects wrong content for the extension, and other extensions (AC6)', async () => {
      const { session, projectId } = await setup();
      const exe = Buffer.concat([Buffer.from('MZ\x90\x00'), Buffer.alloc(2000, 1)]);
      const renamed = await upload(session, projectId, exe, 'spec.pdf').expect(415);
      expect(renamed.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
      await upload(session, projectId, fixture('mixed_th_en.pdf'), 'spec.docx').expect(415);
      await upload(session, projectId, fixture('mixed_th_en.docx'), 'spec.txt').expect(415);
      const other = await upload(session, projectId, Buffer.from('hello'), 'spec.exe').expect(415);
      expect(other.body.error.message).toBe('Only PDF, DOCX and TXT files are supported');
      expect(await prisma.uploadedFile.count({ where: { projectId } })).toBe(0);
    });

    it('accepts exactly 10,485,760 bytes and rejects one byte more (AC6)', async () => {
      const { session, projectId } = await setup();
      const head = Buffer.from('- Login works\n');
      const tail = Buffer.from('\n- Logout works\n');
      const sized = (total: number) =>
        Buffer.concat([head, Buffer.alloc(total - head.length - tail.length, 0x20), tail]);
      const ok = await upload(session, projectId, sized(MB10), 'big.txt').expect(201);
      expect(ok.body.data.sizeBytes).toBe(MB10);
      expect(ok.body.data.items.map((i: { content: string }) => i.content)).toEqual([
        'Login works',
        'Logout works',
      ]);
      const tooBig = await upload(session, projectId, sized(MB10 + 1), 'big.txt').expect(413);
      expect(tooBig.body.error).toMatchObject({
        code: 'FILE_TOO_LARGE',
        message: 'The file is larger than 10 MB',
        details: { limitBytes: MB10 },
      });
    });

    it('accepts 50 PDF pages and rejects 51 (AC6)', async () => {
      const { session, projectId } = await setup();
      const ok = await upload(session, projectId, fixture('limits/pages_50.pdf'), 'p50.pdf').expect(
        201,
      );
      expect(ok.body.data.pageCount).toBe(50);
      const res = await upload(
        session,
        projectId,
        fixture('limits/pages_51.pdf'),
        'p51.pdf',
      ).expect(422);
      expect(res.body.error).toMatchObject({
        code: 'TOO_MANY_PAGES',
        details: { pageCount: 51, limit: 50 },
      });
    });

    it('accepts 200,000 extracted characters and rejects 200,001', async () => {
      const { session, projectId } = await setup();
      const ok = await upload(session, projectId, Buffer.from('ก'.repeat(200_000)), 'a.txt').expect(
        201,
      );
      expect(ok.body.data.charCount).toBe(200_000);
      const res = await upload(
        session,
        projectId,
        Buffer.from('ก'.repeat(200_001)),
        'b.txt',
      ).expect(413);
      expect(res.body.error).toMatchObject({ code: 'TEXT_TOO_LONG', details: { limit: 200_000 } });
    });

    it.each([
      ['limits/encrypted.pdf', 'x.pdf', 422, 'ENCRYPTED_FILE'],
      ['limits/scanned.pdf', 'x.pdf', 422, 'NO_EXTRACTABLE_TEXT'],
      ['limits/zip_bomb.docx', 'x.docx', 413, 'ARCHIVE_EXPANSION_TOO_LARGE'],
    ])('rejects %s (as %s) with %i %s', async (name, fileName, status, code) => {
      const { session, projectId } = await setup();
      const res = await upload(session, projectId, fixture(name), fileName).expect(status);
      expect(res.body.error.code).toBe(code);
      expect(await prisma.uploadedFile.count({ where: { projectId } })).toBe(0);
    });

    it('rejects corrupt files and unsupported text encodings', async () => {
      const { session, projectId } = await setup();
      const corrupt = await upload(
        session,
        projectId,
        Buffer.from('%PDF-1.7\nbroken'),
        'x.pdf',
      ).expect(422);
      expect(corrupt.body.error.code).toBe('CORRUPT_FILE');
      const latin1 = await upload(
        session,
        projectId,
        Buffer.from('Café crème', 'latin1'),
        'x.txt',
      ).expect(422);
      expect(latin1.body.error.code).toBe('UNSUPPORTED_ENCODING');
    });

    it('requires a file, and an upload can only be used in its own project', async () => {
      const { session, projectId } = await setup();
      const none = await as(app, session).post(`/api/projects/${projectId}/uploads`).expect(400);
      expect(none.body.error.code).toBe('FILE_REQUIRED');

      const res = await upload(session, projectId, Buffer.from('- a'), 'a.txt').expect(201);
      const other = await as(app, session)
        .post('/api/projects')
        .send({ name: 'Other' })
        .expect(201);
      await as(app, session)
        .post(`/api/projects/${other.body.data.project.id}/requirements`)
        .send({
          title: 'x',
          sourceType: 'TXT',
          content: '- a',
          uploadedFileId: res.body.data.uploadedFileId,
          items: [{ content: 'a' }],
        })
        .expect(404);
      // The source type must match the uploaded file.
      await as(app, session)
        .post(`/api/projects/${projectId}/requirements`)
        .send({
          title: 'x',
          sourceType: 'PDF',
          content: '- a',
          uploadedFileId: res.body.data.uploadedFileId,
          items: [{ content: 'a' }],
        })
        .expect(400);
    });
  });

  // ------------------------------------------------------------------ review follow-ups

  describe('item text budget (S7-02)', () => {
    const items = (total: number, parts = 2) => {
      const size = Math.floor(total / parts);
      return Array.from({ length: parts }, (_, i) => ({
        content: 'ก'.repeat(i === parts - 1 ? total - size * (parts - 1) : size),
      }));
    };

    it('limits the combined item text of manual requirements to 50,000 on create', async () => {
      const { session, projectId } = await setup();
      const url = `/api/projects/${projectId}/requirements`;
      const body = (total: number) => ({
        title: 't',
        sourceType: 'MANUAL',
        content: '- x',
        items: items(total),
      });
      await as(app, session).post(url).send(body(50_000)).expect(201);
      const res = await as(app, session).post(url).send(body(50_001)).expect(413);
      expect(res.body.error).toMatchObject({
        code: 'TEXT_TOO_LONG',
        details: { limit: 50_000, actual: 50_001, field: 'items' },
      });
    });

    it('applies the same budget to item-only edits', async () => {
      const { session, projectId } = await setup();
      const { id } = (await createManual(session, projectId, ['a']).expect(201)).body.data;
      await as(app, session)
        .patch(`/api/requirements/${id}`)
        .send({ items: items(50_000, 3) })
        .expect(200);
      const res = await as(app, session)
        .patch(`/api/requirements/${id}`)
        .send({ items: items(50_001, 3) })
        .expect(413);
      expect(res.body.error.details).toMatchObject({ field: 'items', actual: 50_001 });
      // The rejected edit changed nothing.
      const after = await as(app, session).get(`/api/requirements/${id}`).expect(200);
      expect(
        after.body.data.items.reduce(
          (n: number, i: { content: string }) => n + i.content.length,
          0,
        ),
      ).toBe(50_000);
    });

    it('allows 200,000 characters of items for uploaded requirements', async () => {
      const { session, projectId } = await setup();
      const up = (await upload(session, projectId, Buffer.from('- a'), 'a.txt').expect(201)).body
        .data;
      const body = (total: number) => ({
        title: 't',
        sourceType: 'TXT',
        content: up.text,
        uploadedFileId: up.uploadedFileId,
        items: items(total, 4),
      });
      const tooMuch = await as(app, session)
        .post(`/api/projects/${projectId}/requirements`)
        .send(body(200_001))
        .expect(413);
      expect(tooMuch.body.error.details).toMatchObject({ limit: 200_000, field: 'items' });
      await as(app, session)
        .post(`/api/projects/${projectId}/requirements`)
        .send(body(200_000))
        .expect(201);
    });
  });

  describe('items per requirement (S7-03)', () => {
    const body = (count: number) => ({
      title: 't',
      sourceType: 'MANUAL',
      content: '- x',
      items: Array.from({ length: count }, (_, i) => ({ content: `item ${i}`, heading: `H ${i}` })),
    });

    it.each([999, 1000])('accepts %i items (1 + 2 x items texts to normalize)', async (count) => {
      const { session, projectId } = await setup();
      const res = await as(app, session)
        .post(`/api/projects/${projectId}/requirements`)
        .send(body(count))
        .expect(201);
      expect(res.body.data.itemCount).toBe(count);
      expect(res.body.data.items.at(-1).code).toBe(`REQ-${String(count).padStart(3, '0')}`);
    });

    it('rejects 1,001 items with VALIDATION_FAILED', async () => {
      const { session, projectId } = await setup();
      const res = await as(app, session)
        .post(`/api/projects/${projectId}/requirements`)
        .send(body(1001))
        .expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('file names (S7-10)', () => {
    it('keeps and checks the real extension of very long names', async () => {
      const { session, projectId } = await setup();
      const longPdf = `${'ก'.repeat(300)}.pdf`;
      const ok = await upload(session, projectId, fixture('mixed_th_en.pdf'), longPdf).expect(201);
      expect(Array.from(ok.body.data.fileName)).toHaveLength(255);
      expect(ok.body.data.fileName.endsWith('.pdf')).toBe(true);

      // Truncating first would have left "…a.pdf" and hidden the real ".exe".
      const disguised = `${'a'.repeat(251)}.pdf.exe`;
      const res = await upload(session, projectId, fixture('mixed_th_en.pdf'), disguised).expect(
        415,
      );
      expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    });
  });

  describe('PDF encryption policy (D1)', () => {
    it('accepts a PDF that opens without a password and extracts it exactly', async () => {
      const { session, projectId } = await setup();
      const res = await upload(
        session,
        projectId,
        fixture('limits/owner_only.pdf'),
        'restricted.pdf',
      ).expect(201);
      expect(squash(res.body.data.text)).toBe(squash(expectedText('mixed_th_en.pdf')));
    });
  });
});

import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CleanupService } from '../../src/cleanup/cleanup.service.js';
import { CleanupModule } from '../../src/cleanup/maintenance.module.js';
import { AppConfigModule } from '../../src/config/config.module.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { hashToken } from '../../src/session/token.js';
import { STORAGE, StorageModule } from '../../src/storage/storage.module.js';
import type { StorageProvider } from '../../src/storage/storage.provider.js';
import { Test } from '@nestjs/testing';
import { createTestApp } from '../support/app.js';
import { as, newSession, type TestSession } from '../support/session.js';

/**
 * Concurrency fixes from the code review (H1, H2, H3, M3).
 *
 * H3 and M3 are made deterministic with a raw transaction that holds the project lock the
 * way link rotation does, while the competing API request runs.
 */
describe('concurrency (code review H1-H3, M3)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let pepper: string;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    prisma = app.get(PrismaService);
    pepper = app.get(ConfigService).get<string>('TOKEN_PEPPER')!;
  });
  afterAll(async () => {
    await app?.close();
  });

  const sessionId = async (session: TestSession) =>
    (
      await prisma.anonymousSession.findUniqueOrThrow({
        where: { tokenHash: hashToken(session.token, pepper) },
      })
    ).id;

  async function projectWithFriend() {
    const owner = await newSession(app);
    const created = (await as(app, owner).post('/api/projects').send({ name: 'P' }).expect(201))
      .body.data;
    const friend = await newSession(app);
    await as(app, friend)
      .post('/api/access-links/exchange')
      .send({ token: created.accessLink.token })
      .expect(200);
    return {
      owner,
      friend,
      projectId: created.project.id as string,
      token: created.accessLink.token,
    };
  }

  /**
   * Resolves once another backend is blocked waiting for a lock, or once pending settles
   * (a request that never waits). Makes the races below deterministic: the revocation is
   * committed only after the competing request has reached the database.
   */
  async function blockedOrDone(client: pg.Client, pending: Promise<unknown>): Promise<void> {
    let done = false;
    void pending.then(
      () => (done = true),
      () => (done = true),
    );
    const deadline = Date.now() + 10_000;
    while (!done && Date.now() < deadline) {
      const { rows } = await client.query(
        'SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND pid <> pg_backend_pid()',
      );
      if (rows[0].n > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /** Revokes the friend's access in a transaction that holds the project lock, like rotation. */
  async function withRevocationInFlight(
    projectId: string,
    friendSessionId: string,
    run: () => Promise<{ status: number }>,
  ): Promise<number> {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM projects WHERE id = $1 FOR UPDATE', [projectId]);
      await client.query(
        'DELETE FROM project_session_access WHERE project_id = $1 AND session_id = $2',
        [projectId, friendSessionId],
      );
      const pending = run().then((res) => res); // access still looks granted to other transactions
      await blockedOrDone(client, pending);
      await client.query('COMMIT');
      return (await pending).status;
    } finally {
      await client.end();
    }
  }

  it('H1: exchange racing a re-issue never leaves access through a revoked link', async () => {
    for (let round = 0; round < 8; round++) {
      const owner = await newSession(app);
      const created = (await as(app, owner).post('/api/projects').send({ name: 'P' }).expect(201))
        .body.data;
      const projectId = created.project.id;
      const joiners = await Promise.all(Array.from({ length: 4 }, () => newSession(app)));
      await Promise.all([
        ...joiners.map((s) =>
          as(app, s).post('/api/access-links/exchange').send({ token: created.accessLink.token }),
        ),
        as(app, owner).post(`/api/projects/${projectId}/access-links`),
      ]);
      // Whatever the interleaving, nobody holds access via a revoked link afterwards.
      const leaked = await prisma.projectSessionAccess.count({
        where: { projectId, accessToken: { revokedAt: { not: null } } },
      });
      expect(leaked).toBe(0);
      for (const s of joiners) await as(app, s).get(`/api/projects/${projectId}`).expect(404);
    }
  });

  it('H1: an exchange that waits on a rotation re-checks the token and fails', async () => {
    const { projectId, token } = await projectWithFriend();
    const stranger = await newSession(app);
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM projects WHERE id = $1 FOR UPDATE', [projectId]);
      await client.query(
        'UPDATE project_access_tokens SET revoked_at = now() WHERE project_id = $1 AND revoked_at IS NULL',
        [projectId],
      );
      const pending = as(app, stranger)
        .post('/api/access-links/exchange')
        .send({ token })
        .then((r) => r);
      await blockedOrDone(client, pending);
      await client.query('COMMIT');
      expect((await pending).status).toBe(404);
    } finally {
      await client.end();
    }
    await as(app, stranger).get(`/api/projects/${projectId}`).expect(404);
  });

  it('H2: parallel re-issues leave exactly one active link, and it is the only one that works', async () => {
    const owner = await newSession(app);
    const projectId = (await as(app, owner).post('/api/projects').send({ name: 'P' }).expect(201))
      .body.data.project.id;
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        as(app, owner).post(`/api/projects/${projectId}/access-links`),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(201));
    const active = await prisma.projectAccessToken.findMany({
      where: { projectId, revokedAt: null },
      select: { tokenHash: true },
    });
    expect(active).toHaveLength(1);
    const tokens = results.map((r) => r.body.data.token as string);
    const working = tokens.filter((t) => hashToken(t, pepper) === active[0]!.tokenHash);
    expect(working).toHaveLength(1);
    for (const t of tokens) {
      const tester = await newSession(app); // exchange is limited to 5/min per session
      const res = await as(app, tester).post('/api/access-links/exchange').send({ token: t });
      expect(res.status).toBe(t === working[0] ? 200 : 404);
    }
  });

  it('H2: the database rejects a second active link for a project', async () => {
    const owner = await newSession(app);
    const projectId = (await as(app, owner).post('/api/projects').send({ name: 'P' }).expect(201))
      .body.data.project.id;
    await expect(
      prisma.projectAccessToken.create({ data: { projectId, tokenHash: 'f'.repeat(64) } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  describe('H3: a mutation racing a revocation of its access is rejected', () => {
    it.each([
      [
        'PATCH project',
        (s: TestSession, p: string) =>
          as(app, s).patch(`/api/projects/${p}`).send({ name: 'hijacked' }),
      ],
      ['DELETE project', (s: TestSession, p: string) => as(app, s).delete(`/api/projects/${p}`)],
      [
        're-issue link',
        (s: TestSession, p: string) => as(app, s).post(`/api/projects/${p}/access-links`),
      ],
      [
        'create requirement',
        (s: TestSession, p: string) =>
          as(app, s)
            .post(`/api/projects/${p}/requirements`)
            .send({ title: 'x', sourceType: 'MANUAL', content: '- x', items: [{ content: 'x' }] }),
      ],
      [
        'upload',
        (s: TestSession, p: string) =>
          as(app, s).post(`/api/projects/${p}/uploads`).attach('file', Buffer.from('- x'), 'x.txt'),
      ],
    ])('%s', async (_name, call) => {
      const { owner, friend, projectId } = await projectWithFriend();
      const status = await withRevocationInFlight(projectId, await sessionId(friend), () =>
        call(friend, projectId),
      );
      expect(status).toBe(404);
      const project = await as(app, owner).get(`/api/projects/${projectId}`).expect(200);
      expect(project.body.data).toMatchObject({ name: 'P', requirementCount: 0 });
      expect(await prisma.uploadedFile.count({ where: { projectId } })).toBe(0);
    });

    it.each([
      ['PATCH requirement', 'patch', { title: 'hijacked' }],
      ['DELETE requirement', 'delete', undefined],
    ] as const)('%s', async (_name, method, body) => {
      const { owner, friend, projectId } = await projectWithFriend();
      const requirementId = (
        await as(app, owner)
          .post(`/api/projects/${projectId}/requirements`)
          .send({ title: 'Mine', sourceType: 'MANUAL', content: '- x', items: [{ content: 'x' }] })
          .expect(201)
      ).body.data.id;
      const status = await withRevocationInFlight(projectId, await sessionId(friend), () => {
        const req = as(app, friend)[method](`/api/requirements/${requirementId}`);
        return body ? req.send(body) : req;
      });
      expect(status).toBe(404);
      const after = await as(app, owner).get(`/api/requirements/${requirementId}`).expect(200);
      expect(after.body.data.title).toBe('Mine');
    });
  });

  describe('M3: cleanup racing an attach', () => {
    let cleanup: CleanupService;
    let storage: StorageProvider;

    beforeAll(async () => {
      const worker = await Test.createTestingModule({
        imports: [AppConfigModule, PrismaModule, StorageModule, CleanupModule],
      }).compile();
      cleanup = worker.get(CleanupService);
      storage = app.get(STORAGE);
    });

    async function oldUpload() {
      const session = await newSession(app);
      const projectId = (
        await as(app, session).post('/api/projects').send({ name: 'P' }).expect(201)
      ).body.data.project.id;
      const upload = (
        await as(app, session)
          .post(`/api/projects/${projectId}/uploads`)
          .attach('file', Buffer.from('- keep me'), 'a.txt')
          .expect(201)
      ).body.data;
      await prisma.uploadedFile.update({
        where: { id: upload.uploadedFileId },
        data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
      });
      const file = await prisma.uploadedFile.findUniqueOrThrow({
        where: { id: upload.uploadedFileId },
      });
      return { session, projectId, upload, file };
    }

    it('an attach in progress wins: the cleanup keeps the row and the bytes', async () => {
      const { projectId, upload, file } = await oldUpload();
      const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await client.connect();
      try {
        // What POST /requirements does: lock the upload row, then insert the requirement.
        await client.query('BEGIN');
        await client.query('SELECT id FROM uploaded_files WHERE id = $1 FOR UPDATE', [file.id]);
        await client.query(
          `INSERT INTO requirements (id, project_id, uploaded_file_id, title, content, content_hash, source_type, updated_at)
           VALUES (gen_random_uuid(), $1, $2, 't', 'c', $3, 'TXT', now())`,
          [projectId, upload.uploadedFileId, 'c'.repeat(64)],
        );
        const sweeping = cleanup.unattachedUploads(new Date());
        await blockedOrDone(client, sweeping);
        await client.query('COMMIT');
        await sweeping;
      } finally {
        await client.end();
      }
      expect(await prisma.uploadedFile.count({ where: { id: file.id } })).toBe(1);
      expect(await storage.exists(file.storageKey)).toBe(true);
    });

    it('a cleaned-up upload cannot be attached afterwards (404)', async () => {
      const { session, projectId, upload, file } = await oldUpload();
      await cleanup.unattachedUploads(new Date());
      expect(await storage.exists(file.storageKey)).toBe(false);
      await as(app, session)
        .post(`/api/projects/${projectId}/requirements`)
        .send({
          title: 't',
          sourceType: 'TXT',
          content: upload.text,
          uploadedFileId: upload.uploadedFileId,
          items: upload.items,
        })
        .expect(404);
    });
  });
});

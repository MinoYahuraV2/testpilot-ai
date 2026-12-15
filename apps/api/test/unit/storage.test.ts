import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalStorageProvider, uploadKey } from '../../src/storage/storage.provider.js';

describe('LocalStorageProvider', () => {
  let dir: string;
  let storage: LocalStorageProvider;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tp-storage-'));
    storage = new LocalStorageProvider(dir);
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('stores, reads, lists and deletes files', async () => {
    const key = uploadKey('3f6c1a8e-0000-4000-8000-000000000001');
    expect(key).toMatch(/^projects\/[0-9a-f-]{36}\/uploads\/[0-9a-f-]{36}$/);
    await storage.put(key, Buffer.from('ข้อมูล'));
    expect(await storage.exists(key)).toBe(true);
    expect((await storage.get(key)).toString('utf8')).toBe('ข้อมูล');

    const listed = [];
    for await (const file of storage.list('projects')) listed.push(file.key);
    expect(listed).toEqual([key]);

    await storage.delete(key);
    await storage.delete(key); // idempotent
    expect(await storage.exists(key)).toBe(false);
  });

  it('refuses keys that could escape the storage root', async () => {
    for (const key of ['../x', 'projects/../../x', '/etc/passwd', 'C:\\x', 'a//b', 'A/B', '']) {
      await expect(storage.put(key, Buffer.from('x'))).rejects.toThrow('Invalid storage key');
    }
  });

  it('reports modification times (used for the orphan grace period)', async () => {
    const key = 'projects/p/uploads/f';
    await storage.put(key, Buffer.from('x'));
    const old = new Date(Date.now() - 2 * 3_600_000);
    await utimes(join(dir, 'projects', 'p', 'uploads', 'f'), old, old);
    for await (const file of storage.list('projects')) {
      expect(Math.abs(file.modifiedAt.getTime() - old.getTime())).toBeLessThan(2000);
    }
  });

  it('removes the temp file when the final rename fails (L1)', async () => {
    const key = 'projects/p/uploads/blocked';
    // A non-empty directory where the file should go makes the rename fail.
    await mkdir(join(dir, 'projects', 'p', 'uploads', 'blocked', 'inner'), { recursive: true });
    await expect(storage.put(key, Buffer.from('data'))).rejects.toThrow();
    const left = await readdir(join(dir, 'projects', 'p', 'uploads'));
    expect(left.filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('sweeps only incomplete writes older than the cutoff, and never lists them (L1)', async () => {
    await storage.put('projects/p/uploads/done', Buffer.from('x'));
    const uploads = join(dir, 'projects', 'p', 'uploads');
    const stale = join(uploads, 'a.1111.tmp');
    const fresh = join(uploads, 'b.2222.tmp');
    await writeFile(stale, 'partial');
    await writeFile(fresh, 'in progress');
    const old = new Date(Date.now() - 2 * 3_600_000);
    await utimes(stale, old, old);

    const listed = [];
    for await (const file of storage.list('projects')) listed.push(file.key);
    expect(listed).toEqual(['projects/p/uploads/done']);

    expect(await storage.sweepIncomplete(new Date(Date.now() - 3_600_000))).toBe(1);
    expect((await readdir(uploads)).sort()).toEqual(['b.2222.tmp', 'done']);
  });
});

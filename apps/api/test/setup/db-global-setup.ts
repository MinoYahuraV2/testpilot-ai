import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import pg from 'pg';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    testDatabaseUrl: string;
  }
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** TEST_DATABASE_URL, or DATABASE_URL with "_test" appended to the database name. */
function resolveTestDatabaseUrl(): URL {
  if (process.env.TEST_DATABASE_URL) return new URL(process.env.TEST_DATABASE_URL);
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL (or TEST_DATABASE_URL) must be set for test:db');
  }
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `${url.pathname.replace(/^\//, '')}_test`;
  return url;
}

/**
 * Recreates the test database from scratch and applies all migrations with
 * `prisma migrate deploy`, so the suite tests exactly what ships.
 */
export default async function setup(project: TestProject): Promise<void> {
  loadDotenv({ path: join(repoRoot, '.env'), quiet: true });

  const testUrl = resolveTestDatabaseUrl();
  const dbName = decodeURIComponent(testUrl.pathname.replace(/^\//, ''));
  // Safety: this setup drops the database. Refuse anything not clearly a test DB.
  if (!/^[A-Za-z0-9_]+_test$/.test(dbName)) {
    throw new Error(`Refusing to recreate database "${dbName}": name must end with "_test"`);
  }

  const adminUrl = new URL(testUrl);
  adminUrl.pathname = '/postgres';
  adminUrl.search = '';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }

  const require = createRequire(join(repoRoot, 'package.json'));
  const prismaCli = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: repoRoot,
    env: { ...process.env, DATABASE_URL: testUrl.toString() },
    stdio: 'inherit',
  });

  project.provide('testDatabaseUrl', testUrl.toString());
}

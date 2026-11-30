import swc from 'unplugin-swc';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

const RUN = Date.now();

/** Schema integration tests: run against a throwaway <db>_test database. */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/db/**/*.test.ts'],
    environment: 'node',
    env: {
      LOG_LEVEL: 'silent',
      RATE_LIMIT_KEY_PREFIX: `test-${RUN}`,
      STORAGE_DIR: join(tmpdir(), `testpilot-storage-${RUN}`),
    },
    fileParallelism: false,
    globalSetup: ['test/setup/db-global-setup.ts'],
    testTimeout: 20_000,
    hookTimeout: 120_000,
  },
});

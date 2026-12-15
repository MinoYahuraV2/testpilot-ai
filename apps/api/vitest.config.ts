import swc from 'unplugin-swc';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

const RUN = Date.now();

export default defineConfig({
  // SWC (not esbuild) so Nest decorator metadata is emitted in tests.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    env: {
      LOG_LEVEL: 'silent',
      RATE_LIMIT_KEY_PREFIX: `test-${RUN}`,
      // The suite creates hundreds of sessions a minute; tests of the global limits set them.
      RATE_LIMIT_SESSION_CREATE_GLOBAL_PER_MINUTE: '100000',
      RATE_LIMIT_EXCHANGE_GLOBAL_PER_MINUTE: '100000',
      STORAGE_DIR: join(tmpdir(), `testpilot-storage-${RUN}`),
    },
    // e2e/db suites share one database; keep files sequential.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});

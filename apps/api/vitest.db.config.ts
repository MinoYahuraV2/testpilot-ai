import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/** Schema integration tests: run against a throwaway <db>_test database. */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/db/**/*.test.ts'],
    environment: 'node',
    env: { LOG_LEVEL: 'silent', RATE_LIMIT_KEY_PREFIX: `test-${Date.now()}` },
    fileParallelism: false,
    globalSetup: ['test/setup/db-global-setup.ts'],
    testTimeout: 20_000,
    hookTimeout: 120_000,
  },
});

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const here = dirname(fileURLToPath(import.meta.url));

// Server-side origin of the NestJS API. The browser always calls same-origin
// /api/*, so the session cookie stays first-party and no CORS is needed.
// Rewrites are resolved at build time: Docker builds pass API_INTERNAL_URL as a build arg.
const apiOrigin = process.env.API_INTERNAL_URL ?? 'http://localhost:3001';

const nextConfig: NextConfig = {
  output: 'standalone',
  // Monorepo root, so standalone output includes workspace packages.
  outputFileTracingRoot: resolve(here, '../..'),
  poweredByHeader: false,
  // Allow multipart overhead above the API's 10 MiB file limit.
  experimental: { proxyClientMaxBodySize: '11mb' },
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: resolve(here, '../..'),
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }];
  },
};

export default nextConfig;

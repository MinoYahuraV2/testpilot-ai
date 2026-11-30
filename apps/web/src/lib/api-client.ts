import axios from 'axios';

/**
 * Browser API client. Always same-origin `/api` (proxied to NestJS by the
 * Next.js rewrite), so the httpOnly session cookie is sent automatically.
 */
export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  timeout: 15_000,
  headers: { Accept: 'application/json' },
  // Health returns 503 with a useful body; let callers inspect non-2xx bodies.
  validateStatus: (status) => status < 600,
});

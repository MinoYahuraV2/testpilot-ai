import { createHmac, randomBytes } from 'node:crypto';

/**
 * Session and access-link tokens: 32 random bytes, base64url (43 chars).
 * Only HMAC-SHA256(token, TOKEN_PEPPER) is stored (ADR-0008). Tokens have 256 bits of
 * entropy, so a fast keyed hash is enough; no password hashing is needed.
 */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string, pepper: string): string {
  return createHmac('sha256', pepper).update(token, 'utf8').digest('hex');
}

/** Reads one cookie from a Cookie header without extra dependencies. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

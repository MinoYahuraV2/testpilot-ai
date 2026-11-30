import { describe, expect, it } from 'vitest';
import { generateToken, hashToken, readCookie } from '../../src/session/token.js';

describe('session tokens', () => {
  it('are 43-char base64url strings with 256 bits of randomness', () => {
    const tokens = new Set(Array.from({ length: 100 }, generateToken));
    expect(tokens.size).toBe(100);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hash with HMAC-SHA256 and depend on the pepper', () => {
    const token = generateToken();
    expect(hashToken(token, 'p'.repeat(32))).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token, 'p'.repeat(32))).toBe(hashToken(token, 'p'.repeat(32)));
    expect(hashToken(token, 'q'.repeat(32))).not.toBe(hashToken(token, 'p'.repeat(32)));
  });
});

describe('readCookie', () => {
  it('finds a cookie among others and decodes it', () => {
    expect(readCookie('a=1; tp_session=abc%2D1; b=2', 'tp_session')).toBe('abc-1');
    expect(readCookie('tp_session_x=1', 'tp_session')).toBeUndefined();
    expect(readCookie(undefined, 'tp_session')).toBeUndefined();
    expect(readCookie('tp_session=%E0%A4%A', 'tp_session')).toBeUndefined();
  });
});

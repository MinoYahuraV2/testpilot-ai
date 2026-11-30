import { describe, expect, it } from 'vitest';
import { redisOptionsFromUrl } from '../../src/redis/redis-options.js';

describe('redisOptionsFromUrl', () => {
  it('parses host, port and defaults', () => {
    expect(redisOptionsFromUrl('redis://localhost:6380')).toMatchObject({
      host: 'localhost',
      port: 6380,
      db: 0,
      username: undefined,
      password: undefined,
      tls: undefined,
    });
  });

  it('parses credentials, db index and TLS', () => {
    expect(redisOptionsFromUrl('rediss://user:p%40ss@cache.example:6390/2')).toMatchObject({
      host: 'cache.example',
      port: 6390,
      db: 2,
      username: 'user',
      password: 'p@ss',
      tls: {},
    });
  });

  it('rejects other protocols and bad db indexes', () => {
    expect(() => redisOptionsFromUrl('http://localhost:6379')).toThrow(/protocol/);
    expect(() => redisOptionsFromUrl('redis://localhost:6379/abc')).toThrow(/database index/);
  });
});

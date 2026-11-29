import { describe, expect, it } from 'vitest';
import { testEnv } from '../../test/env';
import { EnvError } from './env.schema';

const failure = (overrides: Record<string, string | undefined>): string => {
  try {
    testEnv(overrides);
  } catch (e) {
    if (e instanceof EnvError) return e.message;
    throw e;
  }
  throw new Error('expected EnvError');
};

describe('loadEnv', () => {
  it('parses the test env with defaults and booleans', () => {
    const env = testEnv();
    expect(env.PORT).toBe(3000);
    expect(env.COOKIE_SECURE).toBe(false);
    expect(env.ENABLE_JOBS).toBe(false);
    expect(env.TRUST_PROXY).toBe(false);
    expect(env.ACCESS_TOKEN_TTL_SEC).toBe(900);
  });
  it('names a missing DATABASE_URL', () => {
    expect(failure({ DATABASE_URL: undefined })).toMatch(/- DATABASE_URL: /);
  });
  it('names a short JWT_ACCESS_SECRET', () => {
    expect(failure({ JWT_ACCESS_SECRET: 'short' })).toMatch(/- JWT_ACCESS_SECRET: /);
  });
  it('lists every S3 variable when STORAGE_DRIVER=s3', () => {
    const msg = failure({ STORAGE_DRIVER: 's3' });
    for (const k of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])
      expect(msg).toContain(`- ${k}: required when STORAGE_DRIVER=s3`);
  });
  it('requires COOKIE_SECURE in production', () => {
    expect(failure({ NODE_ENV: 'production', COOKIE_SECURE: 'false' })).toContain(
      '- COOKIE_SECURE: must be true in production',
    );
  });
});

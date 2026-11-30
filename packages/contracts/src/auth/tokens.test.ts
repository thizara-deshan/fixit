import { describe, expect, it } from 'vitest';
import { AUTH_TOKEN_TTL_MS } from './tokens';

describe('AUTH_TOKEN_TTL_MS', () => {
  it('is 24 h for confirmation and 1 h for reset (ARCH §6.1)', () => {
    expect(AUTH_TOKEN_TTL_MS.confirm_email).toBe(86_400_000);
    expect(AUTH_TOKEN_TTL_MS.reset_password).toBe(3_600_000);
  });
});

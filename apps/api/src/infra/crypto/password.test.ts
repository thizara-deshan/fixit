import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password';

describe('password', () => {
  it('hashes with argon2id and the ARCH §6.1 cost', async () => {
    const h = await hashPassword('demo1234');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(h, 'demo1234')).toBe(true);
    expect(await verifyPassword(h, 'demo12345')).toBe(false);
  });
});

import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser } from './auth-helpers';
import { resetDb } from './db';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  h.app.get(RateLimiter).reset();
  h.clock.set(TEST_NOW);
  h.mail.clear();
});

const forgot = (email: string) => request(h.server).post('/api/auth/forgot-password').send({ email });

describe('POST /api/auth/forgot-password', () => {
  it('existing account → 204 and a reset email (S9)', async () => {
    await createUser(h.prisma, { email: 'forgot@pw.test' });
    expect((await forgot('Forgot@pw.test')).status).toBe(204);
    expect(h.mail.last()?.subject).toBe('Reset your Fixit password');
    expect(h.mail.last()?.text).toContain('http://localhost:5173/reset-password?token=');
  });
  it('unknown email → the same 204 and no email (no enumeration)', async () => {
    expect((await forgot('ghost@pw.test')).status).toBe(204);
    expect(h.mail.outbox).toHaveLength(0);
  });
  it('Google-only account also gets a link (ARCH §6.1)', async () => {
    await createUser(h.prisma, { email: 'g-only@pw.test', password: null, googleSub: 'g-pw' });
    await forgot('g-only@pw.test');
    expect(h.mail.outbox).toHaveLength(1);
  });
});

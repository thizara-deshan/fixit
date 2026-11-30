import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser, errorOf, login, refreshWith, tokenFromMail } from './auth-helpers';
import { resetDb } from './db';
import { signAccessToken } from './tokens';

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

describe('POST /api/auth/reset-password', () => {
  const reset = (token: string, password = 'newpass123') =>
    request(h.server).post('/api/auth/reset-password').send({ token, password });
  it('sets the new password, rejects the old one, ends every session (A8, AC2, AC4)', async () => {
    await createUser(h.prisma, { email: 'reset@pw.test' });
    const { refresh } = await login(h.server, 'reset@pw.test');
    await forgot('reset@pw.test');
    const token = tokenFromMail(h.mail.last()?.text ?? '');
    expect((await reset(token)).status).toBe(204);
    expect((await refreshWith(h.server, refresh)).status).toBe(401);
    const old = await request(h.server)
      .post('/api/auth/login')
      .send({ email: 'reset@pw.test', password: 'demo1234' });
    expect(errorOf(old).details?.rule).toBe('invalid_credentials');
    expect((await login(h.server, 'reset@pw.test', 'newpass123')).session.user.email).toBe('reset@pw.test');
  });
  it('a used link → 422 token_invalid', async () => {
    await createUser(h.prisma, { email: 'twice@pw.test' });
    await forgot('twice@pw.test');
    const token = tokenFromMail(h.mail.last()?.text ?? '');
    await reset(token);
    const again = await reset(token, 'other1234');
    expect([again.status, errorOf(again).details?.rule]).toEqual([422, 'token_invalid']);
  });
  it('expired after 1 h → 422 token_invalid', async () => {
    await createUser(h.prisma, { email: 'slow@pw.test' });
    await forgot('slow@pw.test');
    const token = tokenFromMail(h.mail.last()?.text ?? '');
    h.clock.advance(3_600_000);
    expect(errorOf(await reset(token)).details?.rule).toBe('token_invalid');
  });
  it('weak password → 400 with SPEC copy', async () => {
    const res = await reset('x'.repeat(43), 'short');
    // same repeated-copy behaviour as the register test (M15 blocker, option 1): the SPEC copy must be present
    expect(errorOf(res).fieldErrors?.password).toContain(
      'Use at least 8 characters with a letter and a number.',
    );
  });
});

describe('POST /api/me/password', () => {
  const change = (token: string, body: object) =>
    request(h.server)
      .post('/api/me/password')
      .set({ Authorization: `Bearer ${token}` })
      .send(body);
  it('204: other sessions end, this one keeps working, old password rejected (AC4)', async () => {
    await createUser(h.prisma, { email: 'change@pw.test' });
    const here = await login(h.server, 'change@pw.test');
    const other = await login(h.server, 'change@pw.test');
    const res = await change(here.accessToken, { currentPassword: 'demo1234', newPassword: 'changed123' });
    expect(res.status).toBe(204);
    expect((await refreshWith(h.server, other.refresh)).status).toBe(401);
    expect((await refreshWith(h.server, here.refresh)).status).toBe(200);
    const old = await request(h.server)
      .post('/api/auth/login')
      .send({ email: 'change@pw.test', password: 'demo1234' });
    expect(old.status).toBe(401);
  });
  it('wrong current → current_password_wrong; same → password_reused', async () => {
    const u = await createUser(h.prisma, { email: 'rules@pw.test' });
    const token = signAccessToken(u.id, ['customer']);
    const wrong = await change(token, { currentPassword: 'nope12345', newPassword: 'changed123' });
    expect([wrong.status, errorOf(wrong).details?.rule]).toEqual([422, 'current_password_wrong']);
    const same = await change(token, { currentPassword: 'demo1234', newPassword: 'demo1234' });
    expect(errorOf(same).details?.rule).toBe('password_reused');
  });
  it('Google-only account → current_password_wrong', async () => {
    const u = await createUser(h.prisma, { email: 'g2@pw.test', password: null, googleSub: 'g-2' });
    const res = await change(signAccessToken(u.id, ['customer']), {
      currentPassword: 'x',
      newPassword: 'changed123',
    });
    expect(errorOf(res).details?.rule).toBe('current_password_wrong');
  });
});

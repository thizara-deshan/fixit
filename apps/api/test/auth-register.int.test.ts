import { ConfirmEmailResult } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser, errorOf, login, tokenFromMail } from './auth-helpers';
import { resetDb } from './db';
import { bearer, signAccessToken } from './tokens';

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

/** The contract may add more messages per field; the SPEC copy must be among them. */
const has = (message: string): string[] => expect.arrayContaining([message]) as string[];

const register = (email: string, fullName = 'Ama Perera', password = 'secret123') =>
  request(h.server).post('/api/auth/register').send({ fullName, email, password });

describe('POST /api/auth/register', () => {
  it('204: unconfirmed customer + confirmation email (A1)', async () => {
    const res = await register('New@Reg.test');
    expect(res.status).toBe(204);
    const user = await h.prisma.user.findUniqueOrThrow({ where: { email: 'new@reg.test' } });
    expect([user.emailConfirmedAt, user.isAdmin, user.status]).toEqual([null, false, 'active']);
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(h.mail.outbox).toHaveLength(1);
    expect(h.mail.last()?.to).toBe('new@reg.test');
    expect(h.mail.last()?.subject).toBe('Confirm your email for Fixit');
    expect(h.mail.last()?.text).toContain('http://localhost:5173/auth/confirm?token=');
    const token = await h.prisma.authToken.findFirstOrThrow({ where: { userId: user.id } });
    expect(token.expiresAt.getTime() - TEST_NOW.getTime()).toBe(86_400_000);
    expect(token.tokenHash).not.toContain(tokenFromMail(h.mail.last()?.text ?? '')); // only the hash is stored
  });
  it('the new account can log in before confirming', async () => {
    await register('early@reg.test');
    expect((await login(h.server, 'early@reg.test', 'secret123')).session.user.emailConfirmed).toBe(false);
  });
  it('taken email (any case) → 409 CONFLICT email_taken, no email', async () => {
    await createUser(h.prisma, { email: 'taken@reg.test' });
    const res = await register('TAKEN@reg.test');
    expect(res.status).toBe(409);
    expect(errorOf(res)).toMatchObject({ code: 'CONFLICT', details: { rule: 'email_taken' } });
    expect(h.mail.outbox).toHaveLength(0);
  });
  it('invalid body → 400 with SPEC copy (M04 AC1)', async () => {
    const res = await request(h.server)
      .post('/api/auth/register')
      .send({ fullName: '', email: '', password: '' });
    expect(res.status).toBe(400);
    expect(errorOf(res).fieldErrors).toMatchObject({
      fullName: has('Enter your full name.'),
      email: has('Enter your email address.'),
      // the contract repeats the SPEC copy once per failed rule (min/letter/number); check it is present
      password: has('Use at least 8 characters with a letter and a number.'),
    });
  });
  it('a failing mail transport never fails the request (D8)', async () => {
    const spy = vi.spyOn(h.mail, 'send').mockRejectedValueOnce(new Error('smtp down'));
    expect((await register('mailfail@reg.test')).status).toBe(204);
    expect(await h.prisma.user.count({ where: { email: 'mailfail@reg.test' } })).toBe(1);
    spy.mockRestore();
  });
});

describe('POST /api/auth/confirm-email', () => {
  const confirm = (token: string) => request(h.server).post('/api/auth/confirm-email').send({ token });
  it('confirms once, then answers already_confirmed (M04 AC2)', async () => {
    await register('confirm@reg.test');
    const token = tokenFromMail(h.mail.last()?.text ?? '');
    const first = await confirm(token);
    expect([first.status, ConfirmEmailResult.parse(first.body).status]).toEqual([200, 'confirmed']);
    const user = await h.prisma.user.findUniqueOrThrow({ where: { email: 'confirm@reg.test' } });
    expect(user.emailConfirmedAt).toEqual(TEST_NOW);
    expect(ConfirmEmailResult.parse((await confirm(token)).body).status).toBe('already_confirmed');
  });
  it('tampered token → 422 token_invalid', async () => {
    const res = await confirm('x'.repeat(43));
    expect(res.status).toBe(422);
    expect(errorOf(res)).toMatchObject({ code: 'RULE_VIOLATION', details: { rule: 'token_invalid' } });
  });
  it('expired after 24 h → 422 token_invalid', async () => {
    await register('late@reg.test');
    const token = tokenFromMail(h.mail.last()?.text ?? '');
    h.clock.advance(86_400_000);
    expect(errorOf(await confirm(token)).details?.rule).toBe('token_invalid');
  });
});

describe('POST /api/auth/resend-confirmation', () => {
  it('unconfirmed → 204 and a new working link', async () => {
    const u = await createUser(h.prisma, { email: 'resend@reg.test', confirmed: false });
    const res = await request(h.server)
      .post('/api/auth/resend-confirmation')
      .set(bearer(signAccessToken(u.id, ['customer'])));
    expect(res.status).toBe(204);
    expect(h.mail.last()?.subject).toBe('Confirm your email for Fixit');
    const ok = await request(h.server)
      .post('/api/auth/confirm-email')
      .send({ token: tokenFromMail(h.mail.last()?.text ?? '') });
    expect(ConfirmEmailResult.parse(ok.body).status).toBe('confirmed');
  });
  it('already confirmed → 204 and no email', async () => {
    const u = await createUser(h.prisma, { email: 'done@reg.test' });
    const res = await request(h.server)
      .post('/api/auth/resend-confirmation')
      .set(bearer(signAccessToken(u.id, ['customer'])));
    expect(res.status).toBe(204);
    expect(h.mail.outbox).toHaveLength(0);
  });
});

import { AccessTokenClaims, AuthSession } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { cookieLine, createUser, DEMO_PASSWORD, errorOf, jwtPayload } from './auth-helpers';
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

const loginReq = (email: string, password = DEMO_PASSWORD) =>
  request(h.server).post('/api/auth/login').send({ email, password });

describe('POST /api/auth/login', () => {
  it('returns AuthSession and an fx_rt cookie with ARCH §6.2 attributes (AC4)', async () => {
    const u = await createUser(h.prisma, { email: 'ama@login.test' });
    const res = await loginReq(' AMA@login.test ');
    expect(res.status).toBe(200);
    const s = AuthSession.parse(res.body);
    expect(s.user).toMatchObject({
      id: u.id,
      roles: ['customer'],
      emailConfirmed: true,
      authMethods: ['password'],
    });
    expect(s.expiresIn).toBe(900);
    const line = cookieLine(res, 'fx_rt') ?? '';
    for (const part of ['HttpOnly', 'SameSite=Lax', 'Path=/api/auth', 'Max-Age=2592000'])
      expect(line).toContain(part);
    expect(line).not.toContain('Secure'); // COOKIE_SECURE=false in tests
    const claims = AccessTokenClaims.parse(jwtPayload(s.accessToken));
    const row = await h.prisma.refreshToken.findFirstOrThrow({ where: { userId: u.id } });
    expect([claims.sub, claims.roles, claims.sid]).toEqual([u.id, ['customer'], row.familyId]);
  });
  it('unconfirmed users can log in (SPEC S5)', async () => {
    await createUser(h.prisma, { email: 'unconf@login.test', confirmed: false });
    const res = await loginReq('unconf@login.test');
    expect(AuthSession.parse(res.body).user.emailConfirmed).toBe(false);
  });
  it('wrong password, unknown email and Google-only all → 401 invalid_credentials (AC3)', async () => {
    await createUser(h.prisma, { email: 'wrong@login.test' });
    await createUser(h.prisma, { email: 'google@login.test', password: null, googleSub: 'g-1' });
    for (const res of [
      await loginReq('wrong@login.test', 'nope12345'),
      await loginReq('nobody@login.test'),
      await loginReq('google@login.test'),
    ]) {
      expect(res.status).toBe(401);
      expect(errorOf(res)).toMatchObject({
        code: 'UNAUTHENTICATED',
        details: { rule: 'invalid_credentials' },
      });
      expect(cookieLine(res, 'fx_rt')).toBeUndefined();
    }
  });
  it('suspended: ACCOUNT_SUSPENDED only after a correct password (AC3)', async () => {
    await createUser(h.prisma, { email: 'susp@login.test', status: 'suspended' });
    const right = await loginReq('susp@login.test');
    expect([right.status, errorOf(right).code]).toEqual([401, 'ACCOUNT_SUSPENDED']);
    const wrong = await loginReq('susp@login.test', 'nope12345');
    expect(errorOf(wrong).details?.rule).toBe('invalid_credentials');
  });
  it('invalid body → 400 with SPEC messages', async () => {
    const res = await request(h.server).post('/api/auth/login').send({ email: '', password: '' });
    expect(res.status).toBe(400);
    expect(errorOf(res).fieldErrors).toMatchObject({
      email: ['Enter your email address.'],
      password: ['Enter your password.'],
    });
  });
});

describe('POST /api/auth/admin/login', () => {
  const adminReq = (email: string, password = DEMO_PASSWORD) =>
    request(h.server).post('/api/auth/admin/login').send({ email, password });
  it('admin → AuthSession with roles [admin] and a cookie', async () => {
    await createUser(h.prisma, { email: 'boss@login.test', isAdmin: true });
    const res = await adminReq('boss@login.test');
    expect(res.status).toBe(200);
    expect(AuthSession.parse(res.body).user.roles).toEqual(['admin']);
    expect(cookieLine(res, 'fx_rt')).toBeDefined();
  });
  it('a customer with the right password gets the same generic 401 (AC3)', async () => {
    await createUser(h.prisma, { email: 'olivia-like@login.test' });
    for (const res of [
      await adminReq('olivia-like@login.test'),
      await adminReq('boss@login.test', 'nope12345'),
    ]) {
      expect(res.status).toBe(401);
      expect(errorOf(res)).toMatchObject({
        code: 'UNAUTHENTICATED',
        details: { rule: 'invalid_credentials' },
      });
    }
  });
  it('admins may also use /auth/login', async () => {
    const res = await loginReq('boss@login.test');
    expect(AuthSession.parse(res.body).user.roles).toEqual(['admin']);
  });
});

describe('Google disabled (AC7)', () => {
  it('GET /api/auth/google → 404 when GOOGLE_CLIENT_ID/SECRET are unset', async () => {
    const res = await request(h.server).get('/api/auth/google');
    expect([res.status, errorOf(res).code]).toEqual([404, 'NOT_FOUND']);
  });
});

import { AccessTokenClaims, AuthSession } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { cookieLine, cookieValue, createUser, errorOf, jwtPayload, login, refreshWith } from './auth-helpers';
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
});

describe('POST /api/auth/refresh', () => {
  it('rotates: new AuthSession, new cookie, same family (sid)', async () => {
    const u = await createUser(h.prisma, { email: 'rot@session.test' });
    const { refresh } = await login(h.server, 'rot@session.test');
    const res = await refreshWith(h.server, refresh);
    expect(res.status).toBe(200);
    const s = AuthSession.parse(res.body);
    expect(s.user.id).toBe(u.id);
    const next = cookieValue(res, 'fx_rt');
    expect(next).not.toBeNull();
    expect(next).not.toBe(refresh);
    const rows = await h.prisma.refreshToken.findMany({ where: { userId: u.id } });
    expect(new Set(rows.map((r) => r.familyId)).size).toBe(1);
    expect(AccessTokenClaims.parse(jwtPayload(s.accessToken)).sid).toBe(rows[0]?.familyId);
  });
  it('replaying a rotated token → 401 and the whole family is revoked (AC4)', async () => {
    await createUser(h.prisma, { email: 'theft@session.test' });
    const { refresh: first } = await login(h.server, 'theft@session.test');
    const second = cookieValue(await refreshWith(h.server, first), 'fx_rt') ?? '';
    const replay = await refreshWith(h.server, first);
    expect([replay.status, errorOf(replay).code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(cookieLine(replay, 'fx_rt')).toMatch(/^fx_rt=;/); // cleared
    expect((await refreshWith(h.server, second)).status).toBe(401); // the thief's/owner's newer token died too
    const live = await h.prisma.refreshToken.count({
      where: { user: { email: 'theft@session.test' }, revokedAt: null },
    });
    expect(live).toBe(0);
  });
  it('cross-origin, header-less and cookie-less calls → 401 (AC8)', async () => {
    await createUser(h.prisma, { email: 'csrf@session.test' });
    const { refresh } = await login(h.server, 'csrf@session.test');
    const cross = await request(h.server)
      .post('/api/auth/refresh')
      .set({ Origin: 'https://evil.test', 'Sec-Fetch-Site': 'cross-site' })
      .set('Cookie', `fx_rt=${refresh}`);
    expect(cross.status).toBe(401);
    const bare = await request(h.server).post('/api/auth/refresh').set('Cookie', `fx_rt=${refresh}`);
    expect(bare.status).toBe(401);
    const noCookie = await request(h.server)
      .post('/api/auth/refresh')
      .set({ Origin: 'http://localhost:5173' });
    expect(noCookie.status).toBe(401);
    // the token was never consumed by the refused calls
    const sameSite = await request(h.server)
      .post('/api/auth/refresh')
      .set({ 'Sec-Fetch-Site': 'same-origin' })
      .set('Cookie', `fx_rt=${refresh}`);
    expect(sameSite.status).toBe(200);
  });
  it('expired after REFRESH_TOKEN_TTL_DAYS → 401', async () => {
    await createUser(h.prisma, { email: 'old@session.test' });
    const { refresh } = await login(h.server, 'old@session.test');
    h.clock.advance(30 * 86_400_000);
    expect((await refreshWith(h.server, refresh)).status).toBe(401);
  });
  it('suspended user (set in the DB) → 401 ACCOUNT_SUSPENDED (BR-41/42)', async () => {
    const u = await createUser(h.prisma, { email: 'susp@session.test' });
    const { refresh } = await login(h.server, 'susp@session.test');
    await h.prisma.user.update({ where: { id: u.id }, data: { status: 'suspended' } });
    const res = await refreshWith(h.server, refresh);
    expect([res.status, errorOf(res).code]).toEqual([401, 'ACCOUNT_SUSPENDED']);
  });
});

describe('POST /api/auth/logout', () => {
  const logout = (refresh?: string) => {
    const r = request(h.server).post('/api/auth/logout').set({ Origin: 'http://localhost:5173' });
    return refresh === undefined ? r : r.set('Cookie', `fx_rt=${refresh}`);
  };
  it('204, clears the cookie, the family is dead (A4)', async () => {
    await createUser(h.prisma, { email: 'bye@session.test' });
    const { refresh } = await login(h.server, 'bye@session.test');
    const res = await logout(refresh);
    expect(res.status).toBe(204);
    expect(cookieLine(res, 'fx_rt')).toMatch(/^fx_rt=;.*Expires=Thu, 01 Jan 1970/);
    expect((await refreshWith(h.server, refresh)).status).toBe(401);
  });
  it('other sessions of the same user survive', async () => {
    await createUser(h.prisma, { email: 'two@session.test' });
    const a = await login(h.server, 'two@session.test');
    const b = await login(h.server, 'two@session.test');
    await logout(a.refresh);
    expect((await refreshWith(h.server, b.refresh)).status).toBe(200);
  });
  it('no cookie → 204; cross-origin → 401', async () => {
    expect((await logout()).status).toBe(204);
    const cross = await request(h.server).post('/api/auth/logout').set({ Origin: 'https://evil.test' });
    expect(cross.status).toBe(401);
  });
});

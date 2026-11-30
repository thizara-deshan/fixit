import { AuthSession } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { GoogleIdentity, type GoogleProfile } from '../src/modules/auth/google-identity';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { cookieLine, cookieValue, createUser, headerOf, refreshWith } from './auth-helpers';
import { resetDb } from './db';

class FakeGoogle extends GoogleIdentity {
  profile: GoogleProfile = { sub: 'g-new', email: 'new@gmail.test', emailVerified: true, name: 'Ama Perera' };
  failExchange = false;
  authUrl(p: { state: string; codeChallenge: string; redirectUri: string }): string {
    const u = new URL('https://accounts.google.test/auth');
    u.searchParams.set('state', p.state);
    u.searchParams.set('code_challenge', p.codeChallenge);
    u.searchParams.set('redirect_uri', p.redirectUri);
    return u.toString();
  }
  exchange(): Promise<GoogleProfile> {
    return this.failExchange ? Promise.reject(new Error('bad code')) : Promise.resolve(this.profile);
  }
}

const fake = new FakeGoogle();
let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp({
    env: { GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret' },
    overrides: [{ provide: GoogleIdentity, useValue: fake }],
  });
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  h.app.get(RateLimiter).reset();
  h.clock.set(TEST_NOW);
  fake.failExchange = false;
});

/** Runs GET /auth/google and returns what the browser would carry to the callback. */
async function startFlow(query: Record<string, string> = {}) {
  const res = await request(h.server).get('/api/auth/google').query(query);
  const location = new URL(headerOf(res, 'location'));
  return {
    res,
    location,
    state: location.searchParams.get('state') ?? '',
    cookie: cookieValue(res, 'fx_gs'),
  };
}

describe('GET /api/auth/google', () => {
  it('302 to Google with PKCE S256, our callback URL and a state cookie (A2)', async () => {
    const { res, location, state, cookie } = await startFlow({ next: '/requests', intent: 'provider' });
    expect(res.status).toBe(302);
    expect(location.origin).toBe('https://accounts.google.test');
    expect(location.searchParams.get('redirect_uri')).toBe('http://localhost:5173/api/auth/google/callback');
    expect(location.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie).not.toBeNull();
    const line = cookieLine(res, 'fx_gs') ?? '';
    for (const part of ['HttpOnly', 'SameSite=Lax', 'Path=/api/auth/google', 'Max-Age=600'])
      expect(line).toContain(part);
  });
});

describe('GET /api/auth/google/callback (AC7)', () => {
  const callback = (query: Record<string, string>, cookie: string | null) => {
    const r = request(h.server).get('/api/auth/google/callback').query(query);
    return cookie === null ? r : r.set('Cookie', `fx_gs=${cookie}`);
  };
  async function signIn(profile: GoogleProfile, start: Record<string, string> = {}) {
    fake.profile = profile;
    const { state, cookie } = await startFlow(start);
    const res = await callback({ code: 'ok', state }, cookie);
    return { res, location: new URL(headerOf(res, 'location')), refresh: cookieValue(res, 'fx_rt') };
  }

  it('new Google user → created confirmed, cookie set, lands on /auth/google/done with next + intent', async () => {
    const { res, location, refresh } = await signIn(
      { sub: 'g-new', email: 'new@gmail.test', emailVerified: true, name: 'Ama Perera' },
      { next: '/providers/p01/request', intent: 'provider' },
    );
    expect(res.status).toBe(302);
    expect(`${location.origin}${location.pathname}`).toBe('http://localhost:5173/auth/google/done');
    expect(location.searchParams.get('next')).toBe('/providers/p01/request');
    expect(location.searchParams.get('intent')).toBe('provider');
    expect(cookieLine(res, 'fx_gs')).toMatch(/^fx_gs=;/); // state cookie cleared
    const user = await h.prisma.user.findUniqueOrThrow({ where: { email: 'new@gmail.test' } });
    expect([user.googleSub, user.passwordHash, user.emailConfirmedAt, user.fullName]).toEqual([
      'g-new',
      null,
      TEST_NOW,
      'Ama Perera',
    ]);
    const session = AuthSession.parse((await refreshWith(h.server, refresh ?? '')).body); // what /auth/google/done does
    expect(session.user).toMatchObject({
      email: 'new@gmail.test',
      emailConfirmed: true,
      authMethods: ['google'],
    });
  });
  it('existing email → linked and confirmed; the same sub signs in next time', async () => {
    const u = await createUser(h.prisma, { email: 'link@gmail.test', confirmed: false });
    const first = await signIn({
      sub: 'g-link',
      email: 'link@gmail.test',
      emailVerified: true,
      name: 'Link',
    });
    expect(first.location.pathname).toBe('/auth/google/done');
    const row = await h.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect([row.googleSub, row.emailConfirmedAt]).toEqual(['g-link', TEST_NOW]);
    const again = await signIn({
      sub: 'g-link',
      email: 'changed@gmail.test',
      emailVerified: true,
      name: 'Link',
    });
    expect(again.location.pathname).toBe('/auth/google/done');
    expect(await h.prisma.user.count({ where: { email: 'changed@gmail.test' } })).toBe(0);
  });
  it('admin email → refused, nothing linked, no cookie', async () => {
    const admin = await createUser(h.prisma, { email: 'boss@gmail.test', isAdmin: true });
    const { location, refresh } = await signIn({
      sub: 'g-boss',
      email: 'boss@gmail.test',
      emailVerified: true,
      name: 'Boss',
    });
    expect(`${location.pathname}${location.search}`).toBe('/login?error=google_cancelled');
    expect(refresh).toBeNull();
    expect((await h.prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).googleSub).toBeNull();
  });
  it('suspended account → /login?error=suspended, not linked', async () => {
    const s = await createUser(h.prisma, { email: 'susp@gmail.test', status: 'suspended' });
    const { location, refresh } = await signIn({
      sub: 'g-susp',
      email: 'susp@gmail.test',
      emailVerified: true,
      name: 'S',
    });
    expect(`${location.pathname}${location.search}`).toBe('/login?error=suspended');
    expect(refresh).toBeNull();
    expect((await h.prisma.user.findUniqueOrThrow({ where: { id: s.id } })).googleSub).toBeNull();
  });
  it('state mismatch, missing cookie, Google error, failed exchange, unverified email → google_cancelled', async () => {
    const before = await h.prisma.user.count();
    const { state, cookie } = await startFlow();
    const outcomes = [
      await callback({ code: 'ok', state: 'wrong' }, cookie),
      await callback({ code: 'ok', state }, null),
      await callback({ error: 'access_denied', state }, cookie),
    ];
    fake.failExchange = true;
    outcomes.push(await callback({ code: 'ok', state }, cookie));
    fake.failExchange = false;
    fake.profile = { sub: 'g-unv', email: 'unv@gmail.test', emailVerified: false, name: 'U' };
    outcomes.push(await callback({ code: 'ok', state }, cookie));
    for (const res of outcomes) {
      expect(res.status).toBe(302);
      expect(headerOf(res, 'location')).toBe('http://localhost:5173/login?error=google_cancelled');
      expect(cookieValue(res, 'fx_rt')).toBeNull();
    }
    expect(await h.prisma.user.count()).toBe(before);
  });
  it('an unsafe next is dropped', async () => {
    const { location } = await signIn(
      { sub: 'g-next', email: 'next@gmail.test', emailVerified: true, name: 'Next' },
      { next: 'https://evil.test' },
    );
    expect(location.search).toBe('');
  });
});

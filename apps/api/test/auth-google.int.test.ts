import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { GoogleIdentity, type GoogleProfile } from '../src/modules/auth/google-identity';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { cookieLine, cookieValue, headerOf } from './auth-helpers';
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

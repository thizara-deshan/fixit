import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { googleStateCookieOptions, readCookie, refreshCookieOptions, userAgentOf } from './cookies';

const env = { COOKIE_SECURE: false, REFRESH_TOKEN_TTL_DAYS: 30 };

describe('auth cookies', () => {
  it('fx_rt options = ARCH §6.2', () => {
    expect(refreshCookieOptions(env)).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/api/auth',
      maxAge: 30 * 86_400_000,
    });
    expect(refreshCookieOptions({ ...env, COOKIE_SECURE: true }).secure).toBe(true);
  });
  it('fx_gs is scoped to the Google routes for 10 minutes', () => {
    expect(googleStateCookieOptions(env)).toMatchObject({
      path: '/api/auth/google',
      maxAge: 600_000,
      httpOnly: true,
    });
  });
  it('readCookie and userAgentOf', () => {
    expect(readCookie({ cookies: { fx_rt: 'abc' } }, 'fx_rt')).toBe('abc');
    expect(readCookie({ cookies: { fx_rt: '' } }, 'fx_rt')).toBeNull();
    expect(readCookie({} as Pick<Request, 'cookies'>, 'fx_rt')).toBeNull();
    expect(userAgentOf({ headers: { 'user-agent': 'x'.repeat(300) } })?.length).toBe(255);
    expect(userAgentOf({ headers: {} })).toBeNull();
  });
});

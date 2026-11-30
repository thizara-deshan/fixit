import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../../config/env.schema';

export const REFRESH_COOKIE = 'fx_rt';
export const GOOGLE_STATE_COOKIE = 'fx_gs';
const REFRESH_PATH = '/api/auth';
const GOOGLE_PATH = '/api/auth/google';
const DAY_MS = 86_400_000;
export const GOOGLE_STATE_TTL_SEC = 600;

type CookieEnv = Pick<Env, 'COOKIE_SECURE' | 'REFRESH_TOKEN_TTL_DAYS'>;

const base = (env: CookieEnv, path: string): CookieOptions => ({
  httpOnly: true,
  secure: env.COOKIE_SECURE,
  sameSite: 'lax',
  path,
});

export const refreshCookieOptions = (env: CookieEnv): CookieOptions => ({
  ...base(env, REFRESH_PATH),
  maxAge: env.REFRESH_TOKEN_TTL_DAYS * DAY_MS,
});
export const googleStateCookieOptions = (env: CookieEnv): CookieOptions => ({
  ...base(env, GOOGLE_PATH),
  maxAge: GOOGLE_STATE_TTL_SEC * 1000,
});

export function setRefreshCookie(res: Response, env: CookieEnv, token: string): void {
  res.cookie(REFRESH_COOKIE, token, refreshCookieOptions(env));
}
export function clearRefreshCookie(res: Response, env: CookieEnv): void {
  res.clearCookie(REFRESH_COOKIE, base(env, REFRESH_PATH));
}
export function setGoogleStateCookie(res: Response, env: CookieEnv, value: string): void {
  res.cookie(GOOGLE_STATE_COOKIE, value, googleStateCookieOptions(env));
}
export function clearGoogleStateCookie(res: Response, env: CookieEnv): void {
  res.clearCookie(GOOGLE_STATE_COOKIE, base(env, GOOGLE_PATH));
}

/** cookie-parser output, typed. Empty → null. */
export function readCookie(req: Pick<Request, 'cookies'>, name: string): string | null {
  const jar = req.cookies as Record<string, unknown> | undefined;
  const value = jar?.[name];
  return typeof value === 'string' && value !== '' ? value : null;
}

export function userAgentOf(req: Pick<Request, 'headers'>): string | null {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' && ua !== '' ? ua.slice(0, 255) : null;
}

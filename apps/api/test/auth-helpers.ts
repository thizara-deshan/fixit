import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { PrismaClient } from '@prisma/client';
import { AuthSession, ErrorEnvelope } from '@fixit/contracts';
import request from 'supertest';
import { hashPassword } from '../src/infra/crypto/password';
import { TEST_NOW } from './app';
import { TEST_ENV_VARS } from './env';

export const DEMO_PASSWORD = 'demo1234';
export const SAME_ORIGIN = { Origin: TEST_ENV_VARS.APP_ORIGIN } as const;

let demoHashP: Promise<string> | null = null;
/** One argon2 hash of demo1234 per test file (hashing is slow by design). */
export const demoHash = (): Promise<string> => (demoHashP ??= hashPassword(DEMO_PASSWORD));

export interface NewUser {
  email?: string;
  fullName?: string;
  password?: string | null; // null = Google-only
  googleSub?: string | null;
  isAdmin?: boolean;
  status?: 'active' | 'suspended';
  confirmed?: boolean;
  mobile?: string | null;
}

export async function createUser(prisma: PrismaClient, o: NewUser = {}) {
  const passwordHash =
    o.password === null
      ? null
      : o.password === undefined || o.password === DEMO_PASSWORD
        ? await demoHash()
        : await hashPassword(o.password);
  return prisma.user.create({
    data: {
      email: o.email ?? `u-${randomUUID().slice(0, 8)}@auth.test`,
      fullName: o.fullName ?? 'Ama Perera',
      passwordHash,
      googleSub: o.googleSub ?? null,
      isAdmin: o.isAdmin ?? false,
      status: o.status ?? 'active',
      emailConfirmedAt: o.confirmed === false ? null : TEST_NOW,
      mobile: o.mobile ?? null,
    },
  });
}

type WithHeaders = { headers: Record<string, unknown> };

export function setCookies(res: WithHeaders): string[] {
  const v = res.headers['set-cookie'];
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  return typeof v === 'string' ? [v] : [];
}
/** The full Set-Cookie line for `name` (for attribute assertions). */
export const cookieLine = (res: WithHeaders, name: string): string | undefined =>
  setCookies(res).find((c) => c.startsWith(`${name}=`));
/** The cookie value; null when absent or cleared. */
export function cookieValue(res: WithHeaders, name: string): string | null {
  const line = cookieLine(res, name);
  if (line === undefined) return null;
  const value = line.slice(name.length + 1).split(';')[0] ?? '';
  return value === '' ? null : decodeURIComponent(value);
}
export function headerOf(res: WithHeaders, name: string): string {
  const v = res.headers[name];
  if (typeof v !== 'string') throw new Error(`missing header ${name}`);
  return v;
}

export const errorOf = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;

/** The link token from a confirmation/reset email body. */
export function tokenFromMail(text: string): string {
  const m = /[?&]token=([A-Za-z0-9_-]+)/.exec(text);
  if (!m?.[1]) throw new Error('no token link in the email');
  return m[1];
}

/** Decodes (does not verify) the access token payload. */
export function jwtPayload(token: string): unknown {
  const part = token.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
}

export async function login(server: Server, email: string, password = DEMO_PASSWORD) {
  const res = await request(server).post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login ${email} → ${String(res.status)}`);
  const session = AuthSession.parse(res.body);
  const refresh = cookieValue(res, 'fx_rt');
  if (refresh === null) throw new Error('login set no fx_rt cookie');
  return { session, accessToken: session.accessToken, refresh };
}

export const refreshWith = (server: Server, refresh: string) =>
  request(server).post('/api/auth/refresh').set(SAME_ORIGIN).set('Cookie', `fx_rt=${refresh}`);

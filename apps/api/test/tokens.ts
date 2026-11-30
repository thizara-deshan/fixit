import { JwtService } from '@nestjs/jwt';
import type { Role } from '@fixit/contracts';
import { TEST_ENV_VARS } from './env';

const jwt = new JwtService({ secret: TEST_ENV_VARS.JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256' } });

/** Test-only access token, signed like TokensService (ARCH §6.2, decision 008). */
export const signAccessToken = (sub: string, roles: Role[], sid?: string): string =>
  jwt.sign(sid === undefined ? { sub, roles } : { sub, roles, sid }, { expiresIn: 900 });
export const signExpiredToken = (sub: string, roles: Role[]): string =>
  jwt.sign({ sub, roles, exp: Math.floor(Date.now() / 1000) - 60 });
export const signWithWrongSecret = (sub: string, roles: Role[]): string =>
  new JwtService({ secret: 'x'.repeat(40) }).sign({ sub, roles }, { expiresIn: 900 });
export const bearer = (token: string): { Authorization: string } => ({ Authorization: `Bearer ${token}` });

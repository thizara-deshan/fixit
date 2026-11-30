import { createHash, randomBytes } from 'node:crypto';

/** 32 random bytes, base64url (43 chars): refresh tokens, email-link tokens, OAuth state, PKCE verifier. */
export const randomToken = (): string => randomBytes(32).toString('base64url');

/** What the DB stores instead of a raw token (ARCH §6.1/§6.2). */
export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** RFC 7636 S256: base64url(SHA-256(verifier)). */
export const pkceChallenge = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');

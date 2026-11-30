import { describe, expect, it } from 'vitest';
import { resolveActor } from './identity';

const b64url = (o: object): string =>
  btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** Same shape as the API's HS256 token (decision 008: includes sid); the signature is never checked by mocks (D2). */
const apiJwt = (claims: object): string =>
  `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.c2lnbmF0dXJlLW5vdC1jaGVja2Vk`;
const withBearer = (token: string): Request =>
  new Request('http://localhost/api/me/provider/dashboard', {
    headers: { Authorization: `Bearer ${token}` },
  });
const FUTURE = 4_102_444_800; // 2100-01-01

describe('resolveActor with a real API access token (AC5, D2)', () => {
  it('seeded user: roles come from the mock db, not the claim', () => {
    const token = apiJwt({ sub: 'u-marcus', roles: ['customer'], sid: 'fam-1', iat: 1, exp: FUTURE });
    expect(resolveActor(withBearer(token))).toEqual({ userId: 'u-marcus', roles: ['customer', 'provider'] });
  });
  it('user that exists only in the real DB → shadow actor from the claims', () => {
    const token = apiJwt({ sub: 'cmnewuser0001', roles: ['customer'], sid: 'fam-2', iat: 1, exp: FUTURE });
    expect(resolveActor(withBearer(token))).toEqual({ userId: 'cmnewuser0001', roles: ['customer'] });
  });
  it('expired token → 401; suspended fixture user → ACCOUNT_SUSPENDED', () => {
    expect(() =>
      resolveActor(withBearer(apiJwt({ sub: 'u-marcus', roles: ['customer'], iat: 1, exp: 2 }))),
    ).toThrow(/expired/);
    expect(() =>
      resolveActor(withBearer(apiJwt({ sub: 'u-ruwan', roles: ['customer'], iat: 1, exp: FUTURE }))),
    ).toThrow(/suspended/i);
  });
});

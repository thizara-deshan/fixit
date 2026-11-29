import type { EndpointDef } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { expectedFor, PERSONAS, type Persona } from './matrix';

const ep = (access: EndpointDef['access'], owner: EndpointDef['owner']) => ({ access, owner });
const check = (e: Pick<EndpointDef, 'access' | 'owner'>, persona: Persona, status: number) =>
  expectedFor(e, persona).accepts(status);

describe('expectedFor (ARCH §9.3)', () => {
  it('public: any persona, never 401/403', () => {
    for (const p of PERSONAS) {
      expect(check(ep(['public'], 'none'), p, 200)).toBe(true);
      expect(check(ep(['public'], 'none'), p, 401)).toBe(false);
    }
  });
  it('anon and suspended get 401 on non-public', () => {
    expect(check(ep(['user'], 'self'), 'anon', 401)).toBe(true);
    expect(check(ep(['admin'], 'none'), 'suspended', 401)).toBe(true);
    expect(check(ep(['user'], 'self'), 'suspended', 200)).toBe(false);
  });
  it('wrong role → 403', () => {
    expect(check(ep(['user'], 'self'), 'admin', 403)).toBe(true);
    expect(check(ep(['provider'], 'self'), 'customer', 403)).toBe(true);
    expect(check(ep(['admin'], 'none'), 'provider', 403)).toBe(true);
  });
  it('other owner → 404; owner → success or rule error', () => {
    const req = ep(['user'], 'request_customer');
    expect(check(req, 'otherCustomer', 404)).toBe(true);
    expect(check(req, 'provider', 404)).toBe(true);
    expect(check(req, 'customer', 200)).toBe(true);
    expect(check(req, 'customer', 422)).toBe(true);
    expect(check(req, 'customer', 404)).toBe(false);
    expect(check(ep(['provider', 'admin'], 'provider_or_admin'), 'admin', 200)).toBe(true);
    expect(check(ep(['provider', 'admin'], 'provider_or_admin'), 'otherProvider', 404)).toBe(true);
  });
});

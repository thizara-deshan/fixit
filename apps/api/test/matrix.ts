import type { Access, EndpointDef, OwnerRule, Role } from '@fixit/contracts';

export const PERSONAS = [
  'anon',
  'customer',
  'otherCustomer',
  'provider',
  'otherProvider',
  'admin',
  'suspended',
] as const;
export type Persona = (typeof PERSONAS)[number];
export type SignedInPersona = Exclude<Persona, 'anon'>;

/** What each persona passes in RolesGuard terms, and the roles its token claims. */
export const PERSONA_ACCESS: Record<SignedInPersona, readonly Access[]> = {
  customer: ['user'],
  otherCustomer: ['user'],
  provider: ['user', 'provider'],
  otherProvider: ['user', 'provider'],
  admin: ['admin'],
  suspended: ['user'],
};
export const PERSONA_ROLES: Record<SignedInPersona, Role[]> = {
  customer: ['customer'],
  otherCustomer: ['customer'],
  provider: ['customer', 'provider'],
  otherProvider: ['customer', 'provider'],
  admin: ['admin'],
  suspended: ['customer'],
};

/** Personas that own the resource the matrix fixture points at; 'any' = no owner restriction. */
const OWNERS: Record<OwnerRule, readonly Persona[] | 'any'> = {
  none: 'any',
  self: 'any',
  request_customer: ['customer'],
  request_provider: ['provider'],
  resource_provider: ['provider'],
  provider_or_admin: ['provider', 'admin'],
};

export interface Expectation {
  label: string;
  accepts: (status: number) => boolean;
}
const exactly = (s: number): Expectation => ({ label: String(s), accepts: (x) => x === s });

export function expectedFor(ep: Pick<EndpointDef, 'access' | 'owner'>, persona: Persona): Expectation {
  if (ep.access.includes('public')) return { label: 'not 401/403', accepts: (s) => s !== 401 && s !== 403 };
  if (persona === 'anon' || persona === 'suspended') return exactly(401);
  if (!PERSONA_ACCESS[persona].some((a) => ep.access.includes(a))) return exactly(403);
  const owners = OWNERS[ep.owner];
  if (owners !== 'any' && !owners.includes(persona)) return exactly(404);
  return {
    label: '2xx or a rule 4xx (never 401/403/404, never 5xx)',
    accepts: (s) => s < 500 && s !== 401 && s !== 403 && s !== 404,
  };
}

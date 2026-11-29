import type { EndpointDef } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { auditRoutes, normalizePath, routedIds, type RouteInfo } from './audit-routes';

const EPS: EndpointDef[] = [
  {
    id: 'health',
    domain: 'infra',
    method: 'GET',
    path: '/health',
    access: ['public'],
    owner: 'none',
    refs: [],
  },
  {
    id: 'me',
    domain: 'auth',
    method: 'GET',
    path: '/auth/me',
    access: ['user', 'admin'],
    owner: 'self',
    refs: [],
  },
];
const route = (over: Partial<RouteInfo>): RouteInfo => ({
  method: 'GET',
  path: '/health',
  isPublic: true,
  roles: undefined,
  handler: 'X.y',
  ...over,
});

describe('normalizePath', () => {
  it.each([
    ['', 'health', '/health'],
    ['/', '/health', '/health'],
    ['me/provider/', '/requests/:ref', '/me/provider/requests/:ref'],
    ['', '', '/'],
  ])('%s + %s → %s', (a, b, out) => {
    expect(normalizePath(a, b)).toBe(out);
  });
});

describe('auditRoutes', () => {
  it('accepts routes that match their entry exactly', () => {
    expect(
      auditRoutes([route({}), route({ path: '/auth/me', isPublic: false, roles: ['admin', 'user'] })], EPS),
    ).toEqual([]);
  });
  it('refuses a route with neither @Public nor @Roles', () => {
    expect(auditRoutes([route({ isPublic: false })], EPS)).toEqual([
      'GET /health (X.y) has neither @Public() nor @Roles()',
    ]);
  });
  it('refuses a route with no ENDPOINTS entry', () => {
    expect(auditRoutes([route({ path: '/throwaway' })], EPS)).toEqual([
      'GET /throwaway (X.y) matches no ENDPOINTS entry',
    ]);
  });
  it('refuses both decorators, duplicates and access drift', () => {
    const errors = auditRoutes(
      [
        route({ roles: ['user'] }),
        route({ handler: 'Z.w' }),
        route({ path: '/auth/me', isPublic: false, roles: ['user'] }),
      ],
      EPS,
    );
    expect(errors).toContain('GET /health (X.y) has both @Public() and @Roles()');
    expect(errors).toContain('GET /health (Z.w) duplicates X.y');
    expect(errors).toContain(
      'GET /auth/me (X.y): decorators say [user] but ENDPOINTS.me.access is [admin,user]',
    );
  });
  it('routedIds lists matched entry ids', () => {
    expect(routedIds([route({}), route({ path: '/nope' })], EPS)).toEqual(['health']);
  });
});

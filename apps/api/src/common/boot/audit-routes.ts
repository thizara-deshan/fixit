import type { EndpointDef } from '@fixit/contracts';

export interface RouteInfo {
  method: string; // 'GET' | 'POST' | …
  path: `/${string}`; // without the /api prefix, Express params (/me/requests/:ref)
  isPublic: boolean;
  roles: readonly string[] | undefined;
  handler: string; // 'Controller.method', for messages
}

export function normalizePath(base: string, sub: string): `/${string}` {
  return `/${[base, sub]
    .flatMap((p) => p.split('/'))
    .filter((s) => s !== '')
    .join('/')}`;
}

const matchesOf = (r: RouteInfo, endpoints: readonly EndpointDef[]) =>
  endpoints.filter((e) => e.method === r.method && e.path === r.path);

/** Every problem found; empty = the app may boot. */
export function auditRoutes(routes: readonly RouteInfo[], endpoints: readonly EndpointDef[]): string[] {
  const errors: string[] = [];
  const seen = new Map<string, string>();
  for (const r of routes) {
    const key = `${r.method} ${r.path}`;
    const label = `${key} (${r.handler})`;
    const dup = seen.get(key);
    if (dup !== undefined) errors.push(`${label} duplicates ${dup}`);
    seen.set(key, r.handler);

    const hasRoles = r.roles !== undefined && r.roles.length > 0;
    if (!r.isPublic && !hasRoles) errors.push(`${label} has neither @Public() nor @Roles()`);
    if (r.isPublic && hasRoles) errors.push(`${label} has both @Public() and @Roles()`);

    const matches = matchesOf(r, endpoints);
    const [ep] = matches;
    if (matches.length !== 1 || ep === undefined) {
      errors.push(
        matches.length === 0
          ? `${label} matches no ENDPOINTS entry`
          : `${label} matches ${String(matches.length)} ENDPOINTS entries`,
      );
      continue;
    }
    const expected = [...ep.access].sort().join(',');
    const actual = r.isPublic ? 'public' : [...(r.roles ?? [])].sort().join(',');
    if ((r.isPublic || hasRoles) && expected !== actual)
      errors.push(`${label}: decorators say [${actual}] but ENDPOINTS.${ep.id}.access is [${expected}]`);
  }
  return errors;
}

/** ENDPOINTS ids that have a Nest route (used by the authorization matrix, D-2). */
export function routedIds(routes: readonly RouteInfo[], endpoints: readonly EndpointDef[]): string[] {
  return routes.flatMap((r) => matchesOf(r, endpoints).map((e) => e.id));
}

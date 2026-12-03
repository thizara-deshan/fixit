import { ENDPOINTS, type EndpointDef, type EndpointId } from '@fixit/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { RouteAuditService } from '../src/common/boot/route-audit.service';
import { StorageService } from '../src/infra/storage/storage.service';
import { createTestApp } from './app';
import { resetDb } from './db';
import { expectedFor, PERSONAS } from './matrix';
import { matrixFixtures } from './matrix-fixtures';
import { sendMatrixCall } from './matrix-http';
import { createMatrixWorld } from './world';

// M18 D-11 / M19 D-7: the requests and reviews rows get their own app (and throttle budget). Top-level await as in authz-matrix.int.test.ts.
const h = await createTestApp();
await resetDb(h.prisma);
const world = await createMatrixWorld(h.prisma, h.app.get(StorageService));
const routed = new Set(h.app.get(RouteAuditService).routedEndpointIds());
afterAll(async () => {
  await h.close();
});

/** Privacy probe (ARCH §9.3, PRODUCT §6.3): no account email and no user id ever appears in a request or review response. */
const secrets = ['@matrix.test', ...Object.values(world.users).map((u) => u.id)];
const endpoints = (Object.values(ENDPOINTS) as EndpointDef[]).filter(
  (ep) => ep.domain === 'requests' || ep.domain === 'reviews',
);

it('covers the 11 §3.4 endpoints and the §3.5 review post', () => {
  expect(endpoints.filter((ep) => ep.domain === 'requests')).toHaveLength(11);
  expect(endpoints.map((ep) => ep.id)).toContain('reviews_create');
});

for (const ep of endpoints) {
  const fixture = matrixFixtures[ep.id as EndpointId];
  if (!routed.has(ep.id) || fixture === undefined) {
    it.todo(`${ep.method} ${ep.path} (${ep.id}) — no API route yet`);
    continue;
  }
  describe(`${ep.method} ${ep.path}`, () => {
    for (const persona of PERSONAS)
      it(persona, async () => {
        const res = await sendMatrixCall(h.server, ep, await fixture(world), persona, world);
        const exp = expectedFor(ep, persona);
        expect(exp.accepts(res.status), `${persona} got ${String(res.status)}, expected ${exp.label}`).toBe(
          true,
        );
        if (res.status < 300)
          for (const secret of secrets)
            expect(res.text, `${ep.id} leaks "${secret}" to ${persona}`).not.toContain(secret);
      });
  });
}

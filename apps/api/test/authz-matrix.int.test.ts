import { ENDPOINTS, type EndpointDef, type EndpointId } from '@fixit/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { RouteAuditService } from '../src/common/boot/route-audit.service';
import { StorageService } from '../src/infra/storage/storage.service';
import { createTestApp } from './app';
import { resetDb } from './db';
import { expectedFor, PERSONAS } from './matrix';
import { matrixFixtures } from './matrix-fixtures';
import { sendMatrixCall } from './matrix-http';
import { createMatrixWorld, type MatrixWorld } from './world';

// Top-level await: the routed ids must be known while tests are being declared.
const h = await createTestApp();
await resetDb(h.prisma);
const world = await createMatrixWorld(h.prisma, h.app.get(StorageService));
const routed = new Set(h.app.get(RouteAuditService).routedEndpointIds());
afterAll(async () => {
  await h.close();
});

/** Privacy probe (ARCH §9.3) for public catalog responses: no account email or user id ever appears. */
const privateStrings = (w: MatrixWorld): string[] => [
  '@matrix.test',
  ...Object.values(w.users).map((u) => u.id),
  w.login.id,
];

describe('matrix guard (D-2)', () => {
  it('every routed ENDPOINTS id has a matrix fixture', () => {
    expect([...routed].filter((id) => !(id in matrixFixtures))).toEqual([]);
  });
  it('every matrix fixture belongs to a routed ENDPOINTS id', () => {
    expect(Object.keys(matrixFixtures).filter((id) => !routed.has(id))).toEqual([]);
  });
});

for (const ep of Object.values(ENDPOINTS) as EndpointDef[]) {
  if (ep.domain === 'requests' || ep.domain === 'reviews') continue; // M18 D-11 / M19 D-7: authz-matrix-requests.int.test.ts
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
        if (ep.domain === 'catalog' && res.status < 300) {
          for (const secret of privateStrings(world))
            expect(res.text, `${ep.id} leaks "${secret}" to ${persona}`).not.toContain(secret);
        }
      });
  });
}

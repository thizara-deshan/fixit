import { ENDPOINTS, type EndpointDef, type EndpointId } from '@fixit/contracts';
import request, { type Test } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { RouteAuditService } from '../src/common/boot/route-audit.service';
import { StorageService } from '../src/infra/storage/storage.service';
import { createTestApp } from './app';
import { resetDb } from './db';
import { expectedFor, PERSONA_ROLES, PERSONAS, type Persona } from './matrix';
import { matrixFixtures, type MatrixCall } from './matrix-fixtures';
import { bearer, signAccessToken } from './tokens';
import { createMatrixWorld, type MatrixWorld } from './world';

// Top-level await: the routed ids must be known while tests are being declared.
const h = await createTestApp();
await resetDb(h.prisma);
const world = await createMatrixWorld(h.prisma, h.app.get(StorageService));
const routed = new Set(h.app.get(RouteAuditService).routedEndpointIds());
afterAll(async () => {
  await h.close();
});

function fill(path: string, params: Record<string, string> = {}): string {
  return path.replace(/:([A-Za-z]+)/g, (_m, name: string) => {
    const v = params[name];
    if (v === undefined) throw new Error(`matrix fixture is missing param :${name} for ${path}`);
    return encodeURIComponent(v);
  });
}

function send(ep: EndpointDef, call: MatrixCall, persona: Persona, w: MatrixWorld): Test {
  const url = `/api${fill(ep.path, call.params)}`;
  const agent = request(h.server);
  const req =
    ep.method === 'GET'
      ? agent.get(url)
      : ep.method === 'POST'
        ? agent.post(url)
        : ep.method === 'PUT'
          ? agent.put(url)
          : ep.method === 'PATCH'
            ? agent.patch(url)
            : agent.delete(url);
  if (persona !== 'anon') req.set(bearer(signAccessToken(w.users[persona].id, PERSONA_ROLES[persona])));
  if (call.headers) req.set(call.headers);
  if (call.query) req.query(call.query);
  if (call.upload) {
    for (const [name, value] of Object.entries(call.fields ?? {})) req.field(name, value);
    return req.attach(call.upload.field, call.upload.buffer, {
      filename: call.upload.filename,
      contentType: call.upload.contentType,
    });
  }
  return call.body === undefined ? req : req.send(call.body as object);
}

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
  const fixture = matrixFixtures[ep.id as EndpointId];
  if (!routed.has(ep.id) || fixture === undefined) {
    it.todo(`${ep.method} ${ep.path} (${ep.id}) — no API route yet`);
    continue;
  }
  describe(`${ep.method} ${ep.path}`, () => {
    for (const persona of PERSONAS)
      it(persona, async () => {
        const res = await send(ep, await fixture(world), persona, world);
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

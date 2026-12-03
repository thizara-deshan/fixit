import type { Server } from 'node:http';
import type { EndpointDef } from '@fixit/contracts';
import request, { type Test } from 'supertest';
import { PERSONA_ROLES, type Persona } from './matrix';
import type { MatrixCall } from './matrix-fixtures';
import { bearer, signAccessToken } from './tokens';
import type { MatrixWorld } from './world';

export function fill(path: string, params: Record<string, string> = {}): string {
  return path.replace(/:([A-Za-z]+)/g, (_m, name: string) => {
    const v = params[name];
    if (v === undefined) throw new Error(`matrix fixture is missing param :${name} for ${path}`);
    return encodeURIComponent(v);
  });
}

/** One matrix call as `persona` (ARCH §9.3). */
export function sendMatrixCall(
  server: Server,
  ep: EndpointDef,
  call: MatrixCall,
  persona: Persona,
  w: MatrixWorld,
): Test {
  const url = `/api${fill(ep.path, call.params)}`;
  const agent = request(server);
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

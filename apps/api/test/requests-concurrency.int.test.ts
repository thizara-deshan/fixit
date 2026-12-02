import { ErrorEnvelope } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createBody, createCustomer, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('races (AC4)', () => {
  it('two simultaneous creates at 4 open → exactly one 200, the other 422 open_limit_reached', async () => {
    const c = await createCustomer(h.prisma);
    for (let i = 0; i < 4; i++)
      await seedRequest(h.prisma, { customer: c, provider: await createListing(h.prisma) });
    const a = await createListing(h.prisma);
    const b = await createListing(h.prisma);
    const [bodyA, bodyB] = [
      await createBody(h.prisma, a.providerId),
      await createBody(h.prisma, b.providerId),
    ];
    const [r1, r2] = await Promise.all([
      request(h.server).post('/api/me/requests').set(c.auth).send(bodyA),
      request(h.server).post('/api/me/requests').set(c.auth).send(bodyB),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 422]);
    const loser = r1.status === 422 ? r1 : r2;
    expect(ErrorEnvelope.parse(loser.body).error.details?.rule).toBe('open_limit_reached');
    expect(
      await h.prisma.serviceRequest.count({
        where: { customerId: c.id, status: { in: ['pending', 'accepted'] } },
      }),
    ).toBe(5);
  });

  it('two simultaneous accepts → one 200, one 409 INVALID_TRANSITION; one event, one email', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    h.mail.clear();
    const accept = () =>
      request(h.server).post(`/api/me/provider/requests/${r.ref}/accept`).set(l.auth).send({});
    const [a1, a2] = await Promise.all([accept(), accept()]);
    expect([a1.status, a2.status].sort()).toEqual([200, 409]);
    const loser = a1.status === 409 ? a1 : a2;
    const err = ErrorEnvelope.parse(loser.body).error;
    expect(err.code).toBe('INVALID_TRANSITION');
    expect(err.details).toEqual({ reason: 'invalid_transition', status: 'accepted' });
    expect(await h.prisma.requestStatusEvent.count({ where: { requestId: r.id, status: 'accepted' } })).toBe(
      1,
    );
    expect(h.mail.outbox.filter((m) => m.to === c.email)).toHaveLength(1);
  });
});

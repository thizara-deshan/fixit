import { DiscoverResult, OwnProvider, ProviderPublicProfile, Service } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { errorOf } from './auth-helpers';
import { resetDb } from './db';
import { createDraft, createListing, seedProviderCatalog, type Persona } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const api = () => request(h.server);
const starting = async (p: Persona) =>
  ProviderPublicProfile.parse((await api().get(`/api/providers/${p.providerId}`).expect(200)).body)
    .startingPrice;
const found = async (q: string) =>
  DiscoverResult.parse((await api().get('/api/providers').query({ q }).expect(200)).body).items.map(
    (c) => c.id,
  );

describe('services (A24, AC4)', () => {
  it('add / edit / delete recompute the starting price and search text in the same write', async () => {
    const l = await createListing(h.prisma); // Leak repair 2,500 / hour
    const added = Service.parse(
      (
        await api()
          .post('/api/me/provider/services')
          .set(l.auth)
          .send({ name: 'Gutter cleaning', price: 1500, unit: 'per_visit' })
          .expect(200)
      ).body,
    );
    expect(await starting(l)).toEqual({ amount: 1500, unit: 'per_visit' });
    expect(
      OwnProvider.parse((await api().get('/api/me/provider').set(l.auth).expect(200)).body).startingPrice,
    ).toEqual({ amount: 1500, unit: 'per_visit' });
    expect(await found('gutter')).toEqual([l.providerId]);

    await api()
      .patch(`/api/me/provider/services/${added.id}`)
      .set(l.auth)
      .send({ name: 'Roof check', price: 3000, unit: 'fixed' })
      .expect(200);
    expect(await starting(l)).toEqual({ amount: 2500, unit: 'per_hour' });
    expect(await found('gutter')).toEqual([]);
    expect(await found('roof check')).toEqual([l.providerId]);

    await api().delete(`/api/me/provider/services/${added.id}`).set(l.auth).expect(204);
    expect(await found('roof check')).toEqual([]);
    expect(await starting(l)).toEqual({ amount: 2500, unit: 'per_hour' });
  });
  it('duplicate names (any case) → 409 service_name_taken', async () => {
    const l = await createListing(h.prisma, {
      services: [
        { name: 'Leak repair', price: 2500, unit: 'per_hour' },
        { name: 'Drain unblock', price: 3000, unit: 'per_visit' },
      ],
    });
    const e = errorOf(
      await api()
        .post('/api/me/provider/services')
        .set(l.auth)
        .send({ name: ' leak REPAIR ', price: 900, unit: 'fixed' })
        .expect(409),
    );
    expect([e.code, e.details?.rule]).toEqual(['CONFLICT', 'service_name_taken']);
    const drain = await h.prisma.service.findFirstOrThrow({
      where: { providerId: l.providerId, nameKey: 'drain unblock' },
    });
    await api()
      .patch(`/api/me/provider/services/${drain.id}`)
      .set(l.auth)
      .send({ name: 'Leak Repair', price: 900, unit: 'fixed' })
      .expect(409);
    await api()
      .patch(`/api/me/provider/services/${drain.id}`)
      .set(l.auth)
      .send({ name: 'Drain Unblock', price: 900, unit: 'fixed' })
      .expect(200); // own name, new case
  });
  it('20 services → 422 services_max; the last one → 422 services_min (BR-14)', async () => {
    const full = await createListing(h.prisma, {
      services: Array.from({ length: 20 }, (_, i) => ({
        name: `Job ${String(i)}`,
        price: 1000 + i,
        unit: 'per_hour' as const,
      })),
    });
    expect(
      errorOf(
        await api()
          .post('/api/me/provider/services')
          .set(full.auth)
          .send({ name: 'One more', price: 900, unit: 'fixed' })
          .expect(422),
      ).details?.rule,
    ).toBe('services_max');
    const one = await createListing(h.prisma);
    const only = await h.prisma.service.findFirstOrThrow({ where: { providerId: one.providerId } });
    expect(
      errorOf(await api().delete(`/api/me/provider/services/${only.id}`).set(one.auth).expect(422)).details
        ?.rule,
    ).toBe('services_min');
  });
  it("another provider's, unknown or malformed id → 404", async () => {
    const a = await createListing(h.prisma);
    const b = await createListing(h.prisma);
    const bs = await h.prisma.service.findFirstOrThrow({ where: { providerId: b.providerId } });
    const body = { name: 'Taken over', price: 900, unit: 'fixed' };
    await api().patch(`/api/me/provider/services/${bs.id}`).set(a.auth).send(body).expect(404);
    await api().delete(`/api/me/provider/services/${bs.id}`).set(a.auth).expect(404);
    await api().patch('/api/me/provider/services/nope').set(a.auth).send(body).expect(404);
    await api().patch('/api/me/provider/services/bad%20id').set(a.auth).send(body).expect(404);
  });
  it('SPEC validation copy; a draft owner is not a provider (403)', async () => {
    const l = await createListing(h.prisma);
    const e = errorOf(
      await api()
        .post('/api/me/provider/services')
        .set(l.auth)
        .send({ name: 'Cheap', price: 50, unit: 'fixed' })
        .expect(400),
    );
    expect(e.fieldErrors?.price).toEqual(['Enter a price in whole rupees, from LKR 100 to LKR 1,000,000.']);
    const d = await createDraft(h.prisma, { step: 4 });
    await api()
      .post('/api/me/provider/services')
      .set(d.auth)
      .send({ name: 'X job', price: 900, unit: 'fixed' })
      .expect(403);
  });
});

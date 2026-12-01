import { DiscoverResult, OwnProvider } from '@fixit/contracts';
import { TOWNS } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { errorOf } from './auth-helpers';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const inTown = async (loc: string, q: string) =>
  DiscoverResult.parse(
    (await request(h.server).get('/api/providers').query({ loc, q }).expect(200)).body,
  ).items.map((c) => c.id);

describe('PUT /me/provider/areas (A25)', () => {
  it('replaces the towns; the new base is dropped from the others; Discover follows (BR-04)', async () => {
    const l = await createListing(h.prisma, { businessName: 'Areas Plumbing', otherTownIds: ['moratuwa'] });
    expect(await inTown('maharagama', 'areas plumbing')).toEqual([]);
    const o = OwnProvider.parse(
      (
        await request(h.server)
          .put('/api/me/provider/areas')
          .set(l.auth)
          .send({ baseTownId: 'maharagama', otherTownIds: ['maharagama', 'colombo'] })
          .expect(200)
      ).body,
    );
    expect(o.baseTown?.id).toBe('maharagama');
    expect(o.otherTowns.map((t) => t.id)).toEqual(['colombo']);
    expect(await inTown('maharagama', 'areas plumbing')).toEqual([l.providerId]);
    expect(await inTown('moratuwa', 'areas plumbing')).toEqual([]);
  });
  it('more than 9 other towns → 400 with the SPEC copy (D-7); unknown town → 400', async () => {
    const l = await createListing(h.prisma);
    const ten = TOWNS.filter((t) => t.active && t.id !== 'colombo')
      .slice(0, 10)
      .map((t) => t.id);
    expect(ten).toHaveLength(10);
    const e = errorOf(
      await request(h.server)
        .put('/api/me/provider/areas')
        .set(l.auth)
        .send({ baseTownId: 'colombo', otherTownIds: ten })
        .expect(400),
    );
    expect(e.fieldErrors?.otherTownIds).toEqual(['You can add up to 9 other towns.']);
    await request(h.server)
      .put('/api/me/provider/areas')
      .set(l.auth)
      .send({ baseTownId: 'atlantis', otherTownIds: [] })
      .expect(400);
  });
});

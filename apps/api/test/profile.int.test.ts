import { ErrorEnvelope, ProviderPublicProfile } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { listedProviders } from './catalog-oracle';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const profile = async (id: string) =>
  ProviderPublicProfile.parse((await request(h.server).get(`/api/providers/${id}`).expect(200)).body);

describe('GET /providers/:id (F-09, M07 AC1)', () => {
  it('returns p01 with owner, services, ordered areas and stored aggregates', async () => {
    const p = await profile('p01');
    const exp = listedProviders(world).find((x) => x.id === 'p01');
    expect(p).toMatchObject({
      id: 'p01',
      businessName: 'Bell & Sons Plumbing',
      ownerName: 'Marcus Bell',
      verified: true,
      paused: false,
      photoUrl: null,
      category: { id: 'plumbing' },
      baseTown: { id: 'colombo' },
      startingPrice: { amount: 2500, unit: 'per_hour' },
      rating: exp?.rating,
      reviewCount: exp?.reviewCount,
    });
    expect(p.ratingSummary).toEqual({ rating: p.rating, reviewCount: p.reviewCount });
    expect(p.services.map((s) => s.id)).toEqual(
      world.services.filter((s) => s.providerId === 'p01').map((s) => s.id),
    );
    expect(p.areas[0]).toMatchObject({ id: 'colombo', isBase: true });
    const rest = p.areas.slice(1);
    expect(rest.every((a) => !a.isBase)).toBe(true);
    expect(rest.map((a) => a.name)).toEqual(
      rest.map((a) => a.name).sort((x, y) => x.localeCompare(y, 'en', { sensitivity: 'base' })),
    );
    expect(p.areas.map((a) => a.id).sort()).toEqual(
      world.areas
        .filter((a) => a.providerId === 'p01')
        .map((a) => a.townId)
        .sort(),
    );
  });

  it('a paused provider is still public, flagged paused', async () => {
    expect((await profile('p13')).paused).toBe(true);
  });

  for (const [id, why] of [
    ['unknown', 'unknown id'],
    ['p11', 'draft listing (Kasun)'],
    ['p14', 'owner suspended'],
    ['x'.repeat(60), 'malformed id'],
  ] as const) {
    it(`${why} → 404 NOT_FOUND`, async () => {
      const res = await request(h.server).get(`/api/providers/${id}`).expect(404);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe('NOT_FOUND');
    });
  }
});

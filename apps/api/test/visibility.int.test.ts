import { DiscoverResult, ENDPOINTS, ErrorEnvelope } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { expectedFeatured } from './catalog-oracle';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const featured = async () =>
  ENDPOINTS.providers_featured.response.parse(
    (await request(h.server).get('/api/providers/featured').expect(200)).body,
  );

async function allIds(raw: Record<string, string>): Promise<string[]> {
  const first = DiscoverResult.parse(
    (await request(h.server).get('/api/providers').query(raw).expect(200)).body,
  );
  const ids = first.items.map((c) => c.id);
  for (let page = 2; page <= first.totalPages; page++) {
    const next = DiscoverResult.parse(
      (
        await request(h.server)
          .get('/api/providers')
          .query({ ...raw, page: String(page) })
          .expect(200)
      ).body,
    );
    ids.push(...next.items.map((c) => c.id));
  }
  return ids;
}

describe('GET /providers/featured (BR-08, AC5)', () => {
  it('returns ≤ 4 verified providers with ≥ 1 review in Top rated order', async () => {
    const cards = await featured();
    expect(cards.map((c) => c.id)).toEqual(expectedFeatured(world));
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThanOrEqual(4);
    for (const c of cards) {
      expect(c.verified).toBe(true);
      expect(c.reviewCount).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('a provider whose user is suspended disappears (BR-41, AC5)', () => {
  it('from Discover, featured, its profile and its reviews', async () => {
    const target = expectedFeatured(world)[0];
    if (target === undefined) throw new Error('fixture has no featured provider');
    const { userId } = await h.prisma.providerProfile.findUniqueOrThrow({
      where: { id: target },
      select: { userId: true },
    });
    expect(await allIds({})).toContain(target);
    await h.prisma.$executeRaw`UPDATE "User" SET status = 'suspended' WHERE id = ${userId}`;
    try {
      expect(await allIds({})).not.toContain(target);
      expect((await featured()).map((c) => c.id)).not.toContain(target);
      for (const path of [`/api/providers/${target}`, `/api/providers/${target}/reviews`]) {
        const res = await request(h.server).get(path).expect(404);
        expect(ErrorEnvelope.parse(res.body).error.code).toBe('NOT_FOUND');
      }
    } finally {
      await h.prisma.$executeRaw`UPDATE "User" SET status = 'active' WHERE id = ${userId}`;
    }
    expect((await featured()).map((c) => c.id)).toContain(target);
  });
});

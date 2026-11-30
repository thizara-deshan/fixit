import { DiscoverResult } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { expectedSearch } from './catalog-oracle';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

/** Page 1 plus the ids of every page, in order. */
async function allPages(raw: Record<string, string>): Promise<{ first: DiscoverResult; ids: string[] }> {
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
  return { first, ids };
}

const TOWNS = ['colombo', 'dehiwala-mount-lavinia', 'maharagama', 'sri-jayawardenepura-kotte'];
const SORTS = ['rating', 'reviews', 'town'];
const COMBOS: Record<string, string>[] = [
  {},
  { sort: 'reviews' },
  { sort: 'town' }, // no town → Top rated (BR-06)
  ...TOWNS.flatMap((loc) => SORTS.map((sort) => ({ loc, sort }))),
  { q: 'plumb' },
  { q: 'plumb', loc: 'dehiwala-mount-lavinia' },
  { q: 'PLUMBING' },
  { q: 'pl' }, // < 4 chars → free text
  { q: 'repair' },
  { q: 'leak' },
  { cat: 'plumbing,cleaning' },
  { cat: 'plumbing', sort: 'reviews' },
  { rating: '3.5' },
  { rating: '4' },
  { rating: '4.5' },
  { verified: '1' },
  { price: '2000' },
  { price: '5000' },
  { price: '10000' },
  { rating: '4.5', verified: '1', loc: 'colombo' },
  { cat: 'painting', price: '2000', sort: 'town', loc: 'negombo' },
  { q: 'repair', cat: 'appliance,electrical', rating: '4', sort: 'reviews' },
];

describe('GET /providers equals compareProviders() + filters over the fixture world (AC4)', () => {
  it('the default search spans more than one page', () => {
    expect(expectedSearch(world, {}).totalPages).toBeGreaterThan(1);
  });
  for (const raw of COMBOS) {
    it(new URLSearchParams(raw).toString() || '(no params)', async () => {
      const exp = expectedSearch(world, raw);
      const got = await allPages(raw);
      expect(got.ids).toEqual(exp.ids);
      expect(got.first.total).toBe(exp.total);
      expect(got.first.totalPages).toBe(exp.totalPages);
      expect(got.first.pageSize).toBe(10);
      expect(got.first.categoryCounts).toEqual(exp.categoryCounts);
      expect(got.first.matchedCategoryId).toBe(exp.matchedCategoryId);
    });
  }
  it('providers with no reviews are excluded under every minimum rating', async () => {
    for (const rating of ['3.5', '4', '4.5']) {
      const { first, ids } = await allPages({ rating });
      expect(first.items.every((c) => c.reviewCount > 0)).toBe(true);
      expect(ids.length).toBe(first.total);
    }
  });
});

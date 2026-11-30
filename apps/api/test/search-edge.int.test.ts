import { DiscoverResult } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const search = async (raw: Record<string, string>): Promise<DiscoverResult> =>
  DiscoverResult.parse((await request(h.server).get('/api/providers').query(raw).expect(200)).body);

describe('Discover query edge cases (AC3)', () => {
  it('q=plumb applies the Plumbing category, not free text (BR-02)', async () => {
    const r = await search({ q: 'plumb' });
    expect(r.matchedCategoryId).toBe('plumbing');
    expect(r.total).toBeGreaterThan(0);
    expect(r.items.every((c) => c.category.id === 'plumbing')).toBe(true);
  });

  for (const q of ['50%_\\', '%', '_', '\\', "'; DROP TABLE x; --"]) {
    it(`q=${JSON.stringify(q)} is matched literally: 0 results, no SQL error`, async () => {
      const r = await search({ q });
      expect(r.total).toBe(0);
      expect(r.items).toEqual([]);
      expect(r.matchedCategoryId).toBeNull();
    });
  }

  it('unknown cat and loc ids are ignored', async () => {
    const withJunk = await search({ cat: 'atlantis,plumbing', loc: 'atlantis' });
    const clean = await search({ cat: 'plumbing' });
    expect(withJunk).toEqual(clean);
  });

  it('page=999 returns the last page', async () => {
    const first = await search({});
    const last = await search({ page: String(first.totalPages) });
    const r = await search({ page: '999' });
    expect(r.page).toBe(first.totalPages);
    expect(r.items.map((c) => c.id)).toEqual(last.items.map((c) => c.id));
  });

  it('junk params render the defaults (M06 AC4)', async () => {
    const junk = await search({
      rating: '9',
      page: '-1',
      cat: ',,x',
      sort: 'nope',
      price: '1',
      verified: 'yes',
    });
    expect(junk).toEqual(await search({}));
  });

  it('no matches → empty page 1 with every active category counted', async () => {
    const r = await search({ q: 'zzzz nothing here' });
    expect([r.total, r.totalPages, r.page, r.items.length]).toEqual([0, 0, 1, 0]);
    expect(Object.keys(r.categoryCounts).sort()).toEqual(
      world.categories
        .filter((c) => c.active)
        .map((c) => c.id)
        .sort(),
    );
  });
});

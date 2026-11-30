import { CatalogResponse, DiscoverResult } from '@fixit/contracts';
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

const getCatalog = async () =>
  CatalogResponse.parse((await request(h.server).get('/api/catalog').expect(200)).body);

describe('GET /catalog', () => {
  it('returns active categories, districts and towns in order (S1, S2)', async () => {
    const c = await getCatalog();
    expect(c.categories).toEqual(
      world.categories
        .filter((x) => x.active)
        .sort((a, b) => a.order - b.order)
        .map(({ id, name, blurb, icon, order }) => ({ id, name, blurb, icon, order })),
    );
    const districts = [...world.districts].sort((a, b) => a.order - b.order);
    expect(c.districts).toEqual(districts.map(({ id, name, order }) => ({ id, name, order })));
    const dOrder = new Map(districts.map((d, i) => [d.id, i]));
    expect(c.towns).toEqual(
      world.towns
        .filter((t) => t.active)
        .sort(
          (a, b) =>
            (dOrder.get(a.districtId) ?? 0) - (dOrder.get(b.districtId) ?? 0) ||
            a.order - b.order ||
            a.id.localeCompare(b.id),
        )
        .map(({ id, name, districtId }) => ({ id, name, districtId })),
    );
    expect([c.categories.length, c.districts.length, c.towns.length]).toEqual([8, 3, 18]);
  });

  it('hidden categories and towns are left out, and search ignores their ids', async () => {
    await h.prisma.category.update({ where: { id: 'handyman' }, data: { active: false } });
    await h.prisma.town.update({ where: { id: 'negombo' }, data: { active: false } });
    try {
      const c = await getCatalog();
      expect(c.categories.map((x) => x.id)).not.toContain('handyman');
      expect(c.towns.map((t) => t.id)).not.toContain('negombo');
      const filtered = DiscoverResult.parse(
        (await request(h.server).get('/api/providers').query({ cat: 'handyman', loc: 'negombo' }).expect(200))
          .body,
      );
      const plain = DiscoverResult.parse((await request(h.server).get('/api/providers').expect(200)).body);
      expect(Object.keys(filtered.categoryCounts)).not.toContain('handyman');
      expect(filtered.total).toBe(plain.total);
    } finally {
      await h.prisma.category.update({ where: { id: 'handyman' }, data: { active: true } });
      await h.prisma.town.update({ where: { id: 'negombo' }, data: { active: true } });
    }
  });
});

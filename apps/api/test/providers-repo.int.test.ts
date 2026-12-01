import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../src/common/errors/app-error';
import {
  assertActiveCategory,
  lockProvider,
  refreshDerived,
  replaceAreas,
  replaceServices,
} from '../src/modules/providers/provider.repo';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createDraft, createListing, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

async function statusOf(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    if (e instanceof AppError) return e.status;
    throw e;
  }
}

describe('provider.repo', () => {
  it('refreshDerived recomputes the starting price and searchText (D-3)', async () => {
    const l = await createListing(h.prisma, { businessName: 'Derived Plumbing' });
    await h.prisma.service.create({
      data: {
        providerId: l.providerId,
        name: 'Gutter Cleaning',
        nameKey: 'gutter cleaning',
        price: 1500,
        unit: 'per_visit',
      },
    });
    await h.prisma.$transaction(async (tx) => {
      await lockProvider(tx, l.providerId);
      await refreshDerived(tx, l.providerId);
    });
    const p = await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: l.providerId } });
    expect([p.startingPrice, p.startingUnit]).toEqual([1500, 'per_visit']);
    expect(p.searchText).toBe('derived plumbing plumbing leak repair gutter cleaning');
  });
  it('refreshDerived clears the starting price when no services are left', async () => {
    const d = await createDraft(h.prisma, { step: 2 });
    await h.prisma.$transaction((tx) => refreshDerived(tx, d.providerId));
    const p = await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: d.providerId } });
    expect([p.startingPrice, p.startingUnit]).toEqual([null, null]);
  });
  it('replaceAreas writes the base and other towns; hidden towns → 400', async () => {
    const l = await createListing(h.prisma, { otherTownIds: ['moratuwa'] });
    await h.prisma.$transaction((tx) =>
      replaceAreas(tx, l.providerId, { baseTownId: 'maharagama', otherTownIds: ['colombo', 'kaduwela'] }),
    );
    const areas = await h.prisma.serviceArea.findMany({
      where: { providerId: l.providerId },
      orderBy: { townId: 'asc' },
    });
    expect(areas.map((a) => [a.townId, a.isBase])).toEqual([
      ['colombo', false],
      ['kaduwela', false],
      ['maharagama', true],
    ]);
    expect(
      (await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: l.providerId } })).baseTownId,
    ).toBe('maharagama');
    await h.prisma.town.update({ where: { id: 'homagama' }, data: { active: false } });
    expect(
      await statusOf(
        h.prisma.$transaction((tx) =>
          replaceAreas(tx, l.providerId, { baseTownId: 'homagama', otherTownIds: [] }),
        ),
      ),
    ).toBe(400);
    expect(
      await statusOf(
        h.prisma.$transaction((tx) =>
          replaceAreas(tx, l.providerId, { baseTownId: 'colombo', otherTownIds: ['nope'] }),
        ),
      ),
    ).toBe(400);
    await h.prisma.town.update({ where: { id: 'homagama' }, data: { active: true } });
  });
  it('replaceServices keeps the submitted order', async () => {
    const d = await createDraft(h.prisma, { step: 3 });
    await h.prisma.$transaction((tx) =>
      replaceServices(
        tx,
        d.providerId,
        [
          { name: 'Zed job', price: 500, unit: 'fixed' },
          { name: 'Alpha job', price: 900, unit: 'per_hour' },
        ],
        TEST_NOW,
      ),
    );
    const rows = await h.prisma.service.findMany({
      where: { providerId: d.providerId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(rows.map((r) => [r.name, r.nameKey])).toEqual([
      ['Zed job', 'zed job'],
      ['Alpha job', 'alpha job'],
    ]);
  });
  it('assertActiveCategory refuses unknown and hidden categories', async () => {
    expect(await statusOf(h.prisma.$transaction((tx) => assertActiveCategory(tx, 'plumbing')))).toBe(0);
    expect(await statusOf(h.prisma.$transaction((tx) => assertActiveCategory(tx, 'nope')))).toBe(400);
  });
});

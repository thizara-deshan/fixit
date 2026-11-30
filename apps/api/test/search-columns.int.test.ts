import { compareProviders, DiscoverResult } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { listedProviders } from './catalog-oracle';

let h: TestHarness;
const listed = listedProviders(buildWorld(TEST_NOW));
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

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

function pick<T>(list: readonly T[], what: string): T {
  const [x] = list;
  if (x === undefined) throw new Error(`fixture has no ${what}`);
  return x;
}

describe('filters read the stored columns (AC4, D9)', () => {
  it('Verified only reads verificationStatus', async () => {
    const p = pick(
      listed.filter((x) => !x.verified),
      'unverified listed provider',
    );
    const before = await h.prisma.providerProfile.findUniqueOrThrow({
      where: { id: p.id },
      select: { verificationStatus: true },
    });
    expect(await allIds({ verified: '1' })).not.toContain(p.id);
    await h.prisma.providerProfile.update({ where: { id: p.id }, data: { verificationStatus: 'verified' } });
    try {
      expect(await allIds({ verified: '1' })).toContain(p.id);
    } finally {
      await h.prisma.providerProfile.update({
        where: { id: p.id },
        data: { verificationStatus: before.verificationStatus },
      });
    }
  });

  it('price steps read startingPrice', async () => {
    const p = pick(
      listed.filter((x) => x.startingPrice > 2000),
      'provider starting above LKR 2,000',
    );
    expect(await allIds({ price: '2000' })).not.toContain(p.id);
    await h.prisma.providerProfile.update({ where: { id: p.id }, data: { startingPrice: 100 } });
    try {
      expect(await allIds({ price: '2000' })).toContain(p.id);
    } finally {
      await h.prisma.providerProfile.update({
        where: { id: p.id },
        data: { startingPrice: p.startingPrice },
      });
    }
  });

  it('a stale ratingAvg on a provider with 0 reviews never passes a minimum rating', async () => {
    const p = pick(
      listed.filter((x) => x.reviewCount === 0),
      'listed provider without reviews',
    );
    await h.prisma.providerProfile.update({ where: { id: p.id }, data: { ratingAvg: 5 } });
    try {
      expect(await allIds({ rating: '3.5' })).not.toContain(p.id);
      expect(await allIds({})).toContain(p.id);
    } finally {
      await h.prisma.providerProfile.update({ where: { id: p.id }, data: { ratingAvg: null } });
    }
  });
});

describe('ties use the same name order as compareProviders (decision 009 §4)', () => {
  it('"apple…" sorts before "Banana…" like localeCompare(en)', async () => {
    const [a, b] = listed.filter((x) => x.reviewCount === 0);
    if (a === undefined || b === undefined) throw new Error('need two listed providers without reviews');
    const renamed = [
      { ...a, businessName: 'Banana Paint Works' },
      { ...b, businessName: 'apple Tree Care' },
    ];
    for (const r of renamed)
      await h.prisma.providerProfile.update({ where: { id: r.id }, data: { businessName: r.businessName } });
    try {
      const ids = (await allIds({})).filter((id) => id === a.id || id === b.id);
      expect(ids).toEqual([...renamed].sort(compareProviders('rating')).map((x) => x.id));
      expect(ids).toEqual([b.id, a.id]);
    } finally {
      for (const x of [a, b])
        await h.prisma.providerProfile.update({
          where: { id: x.id },
          data: { businessName: x.businessName },
        });
    }
  });
});

describe('timing (AC7, informational)', () => {
  it('logs the median GET /providers time over the seeded world', async () => {
    const q = { q: 'repair', loc: 'colombo', rating: '4', sort: 'town' };
    await request(h.server).get('/api/providers').query(q).expect(200); // warm-up
    const times: number[] = [];
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      await request(h.server).get('/api/providers').query(q).expect(200);
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    const median = times[5] ?? Number.NaN;
    console.info(`[M16 AC7] GET /providers median ${median.toFixed(1)} ms over 10 runs (target < 100 ms)`);
    expect(median).toBeLessThan(1000); // loose guard only; the < 100 ms target is read from the log
  });
});

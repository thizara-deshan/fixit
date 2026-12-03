import { DiscoverResult } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer, seedRequest } from './requests';
import { completedDaysAgo, seedReview, syncRating } from './reviews';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const topRated = async (): Promise<string[]> =>
  DiscoverResult.parse(
    (await request(h.server).get('/api/providers').query({ q: 'zephyr', sort: 'rating' }).expect(200)).body,
  ).items.map((c) => c.businessName);

describe('Top rated reflects a new review (AC3)', () => {
  it('A (5.0 · 1) above B (4.0 · 1); a 1-star on A → A 3.0 drops below B', async () => {
    const a = await createListing(h.prisma, { businessName: 'Zephyr Alpha Plumbing' });
    const b = await createListing(h.prisma, { businessName: 'Zephyr Beta Plumbing' });
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: a, rating: 5 });
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: b, rating: 4 });
    await syncRating(h.prisma, a.providerId);
    await syncRating(h.prisma, b.providerId);
    expect(await topRated()).toEqual(['Zephyr Alpha Plumbing', 'Zephyr Beta Plumbing']);

    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: a, ...completedDaysAgo(2) });
    await request(h.server)
      .post(`/api/me/requests/${r.ref}/review`)
      .set(c.auth)
      .send({ rating: 1, text: 'Did not turn up on time.' })
      .expect(200);
    expect(await topRated()).toEqual(['Zephyr Beta Plumbing', 'Zephyr Alpha Plumbing']);
  });
});

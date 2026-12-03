import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recomputeRating } from '../src/modules/reviews/rating.repo';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer } from './requests';
import { aggregatesOf, seedReview } from './reviews';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const recompute = (providerId: string) => h.prisma.$transaction((tx) => recomputeRating(tx, providerId));

describe('recomputeRating (BR-27)', () => {
  it('no reviews → null rating ("New"), count 0', async () => {
    const l = await createListing(h.prisma);
    await h.prisma.providerProfile.update({
      where: { id: l.providerId },
      data: { ratingAvg: 4, reviewCount: 3 },
    });
    expect(await recompute(l.providerId)).toEqual({ rating: null, count: 0 });
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: null, reviewCount: 0 });
  });

  it('averages visible reviews only, rounded to 1 dp (5,4,4,4 → 4.3; hidden 1 ignored)', async () => {
    const l = await createListing(h.prisma);
    for (const rating of [5, 4, 4, 4])
      await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: l, rating });
    await seedReview(h.prisma, {
      customer: await createCustomer(h.prisma),
      provider: l,
      rating: 1,
      visibility: 'hidden',
    });
    expect(await recompute(l.providerId)).toEqual({ rating: 4.3, count: 4 });
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: 4.3, reviewCount: 4 });
  });

  it("touches only that provider's row", async () => {
    const a = await createListing(h.prisma);
    const b = await createListing(h.prisma);
    await h.prisma.providerProfile.update({
      where: { id: b.providerId },
      data: { ratingAvg: 3.5, reviewCount: 2 },
    });
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: a, rating: 2 });
    await recompute(a.providerId);
    expect(await aggregatesOf(h.prisma, b.providerId)).toEqual({ ratingAvg: 3.5, reviewCount: 2 });
  });
});

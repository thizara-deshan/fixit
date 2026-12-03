import { ErrorEnvelope } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer, seedRequest } from './requests';
import { aggregatesOf, completedDaysAgo } from './reviews';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('race (D-4)', () => {
  it('two simultaneous posts on one request → one 200 and one 422 already_reviewed; one review; count 1', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    const send = (rating: number) =>
      request(h.server)
        .post(`/api/me/requests/${r.ref}/review`)
        .set(c.auth)
        .send({ rating, text: 'Simultaneous review text here.' });
    const [a, b] = await Promise.all([send(5), send(1)]);
    expect([a.status, b.status].sort()).toEqual([200, 422]);
    const loser = a.status === 422 ? a : b;
    expect(ErrorEnvelope.parse(loser.body).error.details?.rule).toBe('already_reviewed');
    expect(await h.prisma.review.count({ where: { requestId: r.id } })).toBe(1);
    const winner = a.status === 200 ? 5 : 1;
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: winner, reviewCount: 1 });
  });

  it('posts on two requests of the same provider at once → both counted', async () => {
    const l = await createListing(h.prisma);
    const c1 = await createCustomer(h.prisma);
    const c2 = await createCustomer(h.prisma);
    const r1 = await seedRequest(h.prisma, { customer: c1, provider: l, ...completedDaysAgo(2) });
    const r2 = await seedRequest(h.prisma, { customer: c2, provider: l, ...completedDaysAgo(2) });
    const [a, b] = await Promise.all([
      request(h.server)
        .post(`/api/me/requests/${r1.ref}/review`)
        .set(c1.auth)
        .send({ rating: 5, text: 'Great work, thanks a lot.' }),
      request(h.server)
        .post(`/api/me/requests/${r2.ref}/review`)
        .set(c2.auth)
        .send({ rating: 2, text: 'Not great, came late.' }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: 3.5, reviewCount: 2 }); // provider lock: no lost update
  });
});

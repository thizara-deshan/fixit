import {
  DiscoverResult,
  ErrorEnvelope,
  ProviderDashboard,
  ProviderPublicProfile,
  PublicReviewPage,
  ratingFrom,
  Review,
} from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { authAs } from './providers';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
const olivia = authAs('u-olivia');
const marcus = authAs('u-marcus', ['customer', 'provider']);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const visibleP01 = world.reviews
  .filter((v) => v.providerId === 'p01' && v.visibility === 'visible')
  .map((v) => v.rating);
const expected = ratingFrom([...visibleP01, 1]);

describe('Olivia posts 1 star on FX-2046 (p01) — AC2, AC3, AC5', () => {
  let posted: Review;

  it('200; the review is hers as "Olivia M."', async () => {
    const res = await request(h.server)
      .post('/api/me/requests/FX-2046/review')
      .set(olivia)
      .send({ rating: 1, text: 'Did not fix the leak properly.' })
      .expect(200);
    posted = Review.parse(res.body);
    expect(posted).toMatchObject({
      authorDisplayName: 'Olivia M.',
      providerId: 'p01',
      requestRef: 'FX-2046',
    });
    expect(res.text).not.toContain('olivia@fixit.test');
    expect(res.text).not.toContain('u-olivia');
  });

  it('GET /providers/p01 shows the recomputed rating (1 dp) and count', async () => {
    const p = ProviderPublicProfile.parse(
      (await request(h.server).get('/api/providers/p01').expect(200)).body,
    );
    expect(p.ratingSummary).toEqual({ rating: expected.rating, reviewCount: expected.count });
    expect(p.ratingSummary.reviewCount).toBe(visibleP01.length + 1);
  });

  it('Discover card shows the same figures; Top rated is ordered by the stored rating', async () => {
    const byName = DiscoverResult.parse(
      (await request(h.server).get('/api/providers').query({ q: 'Bell & Sons' }).expect(200)).body,
    );
    expect(byName.items.find((c) => c.id === 'p01')).toMatchObject({
      rating: expected.rating,
      reviewCount: expected.count,
    });
    const top = DiscoverResult.parse(
      (await request(h.server).get('/api/providers').query({ cat: 'plumbing', sort: 'rating' }).expect(200))
        .body,
    );
    const ratings = top.items.map((c) => c.rating ?? -1); // "New" sorts last
    expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
  });

  it("S20: Marcus's Average rating tile shows the new figures", async () => {
    const dash = ProviderDashboard.parse(
      (await request(h.server).get('/api/me/provider/dashboard').set(marcus).expect(200)).body,
    );
    expect(dash.stats).toMatchObject({ rating: expected.rating, reviewCount: expected.count });
  });

  it('S3: the new review is first on page 1', async () => {
    const page = PublicReviewPage.parse(
      (await request(h.server).get('/api/providers/p01/reviews').expect(200)).body,
    );
    expect(page.items[0]).toMatchObject({ id: posted.id, authorDisplayName: 'Olivia M.', rating: 1 });
  });

  it('reposting FX-2046 → 422 already_reviewed (S16 then redirects to S15)', async () => {
    const res = await request(h.server)
      .post('/api/me/requests/FX-2046/review')
      .set(olivia)
      .send({ rating: 5, text: 'Trying to post twice here.' })
      .expect(422);
    expect(ErrorEnvelope.parse(res.body).error.details?.rule).toBe('already_reviewed');
  });

  it('FX-2029 (completed 35 days ago) → 422 review_window_closed', async () => {
    const res = await request(h.server)
      .post('/api/me/requests/FX-2029/review')
      .set(olivia)
      .send({ rating: 5, text: 'Late review for an old job.' })
      .expect(422);
    expect(ErrorEnvelope.parse(res.body).error.details?.rule).toBe('review_window_closed');
  });
});

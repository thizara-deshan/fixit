import { CustomerRequestView, ErrorEnvelope, PublicReviewPage, Review } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { authAs, createListing, seedProviderCatalog } from './providers';
import { createCustomer, seedRequest } from './requests';
import { aggregatesOf, completedDaysAgo, REVIEW_BODY, seedReview, syncRating } from './reviews';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const post = (ref: string, auth: { Authorization: string }, body: unknown = REVIEW_BODY) =>
  request(h.server)
    .post(`/api/me/requests/${ref}/review`)
    .set(auth)
    .send(body as object);

describe('POST /me/requests/:ref/review — success (F-28, F-29)', () => {
  it('200 Review, stored, aggregates recomputed from visible reviews in the same request', async () => {
    const l = await createListing(h.prisma);
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: l, rating: 5 });
    await seedReview(h.prisma, {
      customer: await createCustomer(h.prisma),
      provider: l,
      rating: 1,
      visibility: 'hidden',
    });
    await syncRating(h.prisma, l.providerId); // before: 5.0 · 1
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    const before = await h.prisma.serviceRequest.findUniqueOrThrow({
      where: { id: r.id },
      select: { status: true, updatedAt: true },
    });

    const res = await post(r.ref, c.auth, { rating: 2, text: '  Arrived late but fixed it.  ' }).expect(200);
    const v = Review.parse(res.body);
    expect(v).toMatchObject({
      authorDisplayName: 'Olivia M.',
      rating: 2,
      text: 'Arrived late but fixed it.', // trimmed (BR-26)
      createdAt: TEST_NOW.toISOString(),
      reply: null,
      requestRef: r.ref,
      serviceName: 'Leak repair',
      providerId: l.providerId,
      visibility: 'visible',
    });
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: 3.5, reviewCount: 2 }); // [5, 2]
    // D-5: the request row is untouched
    expect(
      await h.prisma.serviceRequest.findUniqueOrThrow({
        where: { id: r.id },
        select: { status: true, updatedAt: true },
      }),
    ).toEqual(before);
  });

  it('S15 shows "Your review" and the eligibility is gone afterwards', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    const v = Review.parse((await post(r.ref, c.auth).expect(200)).body);
    const view = CustomerRequestView.parse(
      (await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200)).body,
    );
    expect(view.review?.eligible).toBe(false);
    expect(view.review?.own).toMatchObject({
      id: v.id,
      rating: 4,
      text: REVIEW_BODY.text,
      visibility: 'visible',
    });
  });

  it('AC5: first on the public profile reviews, as "Olivia M.", with no author email or id (privacy probe)', async () => {
    const l = await createListing(h.prisma);
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: l, rating: 5 });
    await syncRating(h.prisma, l.providerId);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    const res = await post(r.ref, c.auth).expect(200);
    for (const secret of [c.email, c.id, 'Martinez']) expect(res.text).not.toContain(secret);
    const page = await request(h.server).get(`/api/providers/${l.providerId}/reviews`).expect(200);
    const first = PublicReviewPage.parse(page.body).items[0];
    expect(first).toMatchObject({ id: Review.parse(res.body).id, authorDisplayName: 'Olivia M.' });
    for (const secret of [c.email, c.id]) expect(page.text).not.toContain(secret);
  });
});

describe('validation (AC4, BR-26) → 400 with the SPEC copy, nothing stored', () => {
  it.each([
    [{ rating: 4, text: '123456789' }, 'text', 'Write at least 10 characters.'],
    [{ rating: 4, text: '   short   ' }, 'text', 'Write at least 10 characters.'],
    [{ rating: 4, text: 'x'.repeat(1001) }, 'text', 'Keep your review under 1,000 characters.'],
    [{ rating: 0, text: REVIEW_BODY.text }, 'rating', 'Choose a star rating.'],
    [{ rating: 6, text: REVIEW_BODY.text }, 'rating', 'Choose a star rating.'],
    [{ rating: 3.5, text: REVIEW_BODY.text }, 'rating', 'Choose a star rating.'],
    [{ text: REVIEW_BODY.text }, 'rating', 'Choose a star rating.'],
  ])('%j → %s: %s', async (body, field, message) => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    const res = await post(r.ref, c.auth, body).expect(400);
    const err = ErrorEnvelope.parse(res.body).error;
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.fieldErrors?.[field]).toEqual([message]);
    expect(await h.prisma.review.count({ where: { requestId: r.id } })).toBe(0);
  });
});

describe('rules (BR-24, BR-25) → 422, ownership → 404; aggregates unchanged', () => {
  const ruleOf = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error.details?.rule;

  it.each(['pending', 'accepted', 'declined', 'cancelled', 'expired'] as const)(
    '%s request → 422 review_not_eligible',
    async (status) => {
      const l = await createListing(h.prisma);
      const c = await createCustomer(h.prisma);
      const r = await seedRequest(h.prisma, { customer: c, provider: l, status });
      const res = await post(r.ref, c.auth).expect(422);
      expect(ruleOf(res)).toBe('review_not_eligible');
    },
  );

  it('completed 31 days ago → 422 review_window_closed; 29 days ago → 200', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const old = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(31) });
    expect(ruleOf(await post(old.ref, c.auth).expect(422))).toBe('review_window_closed');
    const recent = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(29) });
    await post(recent.ref, c.auth).expect(200);
  });

  it('second post → 422 already_reviewed; one review; aggregates unchanged', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    await post(r.ref, c.auth).expect(200);
    const after1 = await aggregatesOf(h.prisma, l.providerId);
    expect(
      ruleOf(await post(r.ref, c.auth, { rating: 1, text: 'Changed my mind about it.' }).expect(422)),
    ).toBe('already_reviewed');
    expect(await h.prisma.review.count({ where: { requestId: r.id } })).toBe(1);
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual(after1);
  });

  it("another customer's request → 404 NOT_FOUND", async () => {
    const l = await createListing(h.prisma);
    const owner = await createCustomer(h.prisma);
    const other = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: owner, provider: l, ...completedDaysAgo(2) });
    const res = await post(r.ref, other.auth).expect(404);
    expect(ErrorEnvelope.parse(res.body).error.code).toBe('NOT_FOUND');
    expect(await h.prisma.review.count({ where: { requestId: r.id } })).toBe(0);
  });

  it("the request's provider (signed in as a user) → 404", async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    await post(r.ref, authAs(l.userId, ['customer', 'provider'])).expect(404);
  });

  it('unknown and malformed refs → 404', async () => {
    const c = await createCustomer(h.prisma);
    await post('FX-99999', c.auth).expect(404);
    await post('not-a-ref', c.auth).expect(404);
  });

  it('a 422 or 404 leaves the aggregates as they were', async () => {
    const l = await createListing(h.prisma);
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: l, rating: 5 });
    await syncRating(h.prisma, l.providerId);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    await post(r.ref, c.auth).expect(422);
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: 5, reviewCount: 1 });
  });
});

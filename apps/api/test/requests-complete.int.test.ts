import { CustomerRequestView, ErrorEnvelope, ProviderRequestView, reviewDeadline } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog, type Persona } from './providers';
import { createCustomer, day, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const complete = (l: Persona, ref: string, body: object = {}) =>
  request(h.server).post(`/api/me/provider/requests/${ref}/complete`).set(l.auth).send(body);

describe('POST …/complete (A16, BR-32)', () => {
  it('before the preferred date → 409 before_preferred_date (AC6)', async () => {
    const l = await createListing(h.prisma);
    const r = await seedRequest(h.prisma, {
      customer: await createCustomer(h.prisma),
      provider: l,
      status: 'accepted',
      preferredDate: day(1),
    });
    const res = await complete(l, r.ref).expect(409);
    expect(ErrorEnvelope.parse(res.body).error.details).toEqual({
      reason: 'before_preferred_date',
      status: 'accepted',
    });
  });

  it('on the preferred date: completed with the final price; the customer gets the review link (AC7)', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing' });
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, {
      customer: c,
      provider: l,
      status: 'accepted',
      preferredDate: day(0),
      agreedPrice: 6000,
    });
    h.mail.clear();
    const v = ProviderRequestView.parse((await complete(l, r.ref, { agreedPrice: 6500 }).expect(200)).body);
    expect(v).toMatchObject({
      status: 'completed',
      closedBy: 'provider',
      agreedPrice: 6500,
      completedAt: TEST_NOW.toISOString(),
      canComplete: false,
      reviewDeadline: reviewDeadline(TEST_NOW).toISOString(),
    });
    expect(v.customer.revealed).toBe(true);
    expect(h.mail.outbox).toHaveLength(1);
    expect(h.mail.outbox[0]).toMatchObject({
      to: c.email,
      subject: 'How did Bell & Sons Plumbing do? Leave a review',
    });
    expect(h.mail.outbox[0]?.text).toContain(`http://localhost:5173/requests/${r.ref}/review`);
    const s15 = CustomerRequestView.parse(
      (await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200)).body,
    );
    expect(s15.review).toMatchObject({
      eligible: true,
      deadline: reviewDeadline(TEST_NOW).toISOString(),
      own: null,
    });
  });

  it('an omitted price keeps the agreed price; a pending request → 409 invalid_transition', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, {
      customer: c,
      provider: l,
      status: 'accepted',
      preferredDate: day(0),
      agreedPrice: 6000,
    });
    expect(ProviderRequestView.parse((await complete(l, r.ref).expect(200)).body).agreedPrice).toBe(6000);
    const p = await seedRequest(h.prisma, { customer: c, provider: l, preferredDate: day(3) });
    expect(ErrorEnvelope.parse((await complete(l, p.ref).expect(409)).body).error.details?.reason).toBe(
      'invalid_transition',
    );
  });
});

import { cancelDeadline, CustomerRequestView, ErrorEnvelope, MyRequestList } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer, day, hoursBefore, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterEach(() => {
  h.clock.set(TEST_NOW);
});
afterAll(async () => {
  await h.close();
});

type Auth = { Authorization: string };
const list = async (auth: Auth, query: Record<string, string> = {}) =>
  MyRequestList.parse(
    (await request(h.server).get('/api/me/requests').query(query).set(auth).expect(200)).body,
  );
const cancel = (auth: Auth, ref: string, body: object = {}) =>
  request(h.server).post(`/api/me/requests/${ref}/cancel`).set(auth).send(body);

describe('GET /me/requests (F-12, S14)', () => {
  it('own rows only, newest update first, counts per group, 20 per page', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const other = await createCustomer(h.prisma);
    for (let i = 0; i < 21; i++)
      await seedRequest(h.prisma, {
        customer: c,
        provider: l,
        status: 'declined',
        createdAt: hoursBefore(10 + i),
      });
    await seedRequest(h.prisma, { customer: c, provider: l, status: 'pending' });
    await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    await seedRequest(h.prisma, { customer: c, provider: l, status: 'completed', preferredDate: day(0) });
    const foreign = await seedRequest(h.prisma, { customer: other, provider: l });
    const all = await list(c.auth);
    expect(all.counts).toEqual({ all: 24, open: 2, completed: 1, closed: 21 });
    expect([all.total, all.totalPages, all.pageSize, all.items.length]).toEqual([24, 2, 20, 20]);
    const updated = all.items.map((v) => v.updatedAt);
    expect(updated).toEqual([...updated].sort().reverse());
    expect(all.items.map((v) => v.ref)).not.toContain(foreign.ref);
    const closedPage2 = await list(c.auth, { status: 'closed', page: '2' });
    expect([closedPage2.total, closedPage2.items.length]).toEqual([21, 1]);
    expect((await list(c.auth, { status: 'open' })).items.map((v) => v.status).sort()).toEqual([
      'accepted',
      'pending',
    ]);
    expect((await list(c.auth, { status: 'bogus' })).total).toBe(24); // invalid → default (all)
  });
  it('a customer with no requests gets an empty first page', async () => {
    const c = await createCustomer(h.prisma);
    expect(await list(c.auth)).toMatchObject({
      items: [],
      total: 0,
      totalPages: 0,
      counts: { all: 0, open: 0, completed: 0, closed: 0 },
    });
  });
});

describe('GET /me/requests/:ref (S15)', () => {
  it("another customer's, unknown or malformed ref → 404", async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const other = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200);
    await request(h.server).get(`/api/me/requests/${r.ref}`).set(other.auth).expect(404);
    await request(h.server).get('/api/me/requests/FX-99999').set(c.auth).expect(404);
    await request(h.server).get('/api/me/requests/nope').set(c.auth).expect(404);
  });
});

describe('POST /me/requests/:ref/cancel (A12, BR-30)', () => {
  it('pending → cancelled by you with the reason; the provider is emailed', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing' });
    const c = await createCustomer(h.prisma, { fullName: 'Olivia Martinez' });
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    h.mail.clear();
    const v = CustomerRequestView.parse(
      (await cancel(c.auth, r.ref, { reason: 'Plans changed.' }).expect(200)).body,
    );
    expect(v).toMatchObject({
      status: 'cancelled',
      closedBy: 'customer',
      reason: 'Plans changed.',
      canCancel: false,
    });
    expect(v.provider.mobile).toBeNull();
    expect(v.history.at(-1)).toEqual({
      status: 'cancelled',
      at: TEST_NOW.toISOString(),
      actor: 'customer',
      actorName: null,
      reason: 'Plans changed.',
    });
    expect(h.mail.outbox).toHaveLength(1);
    expect(h.mail.outbox[0]).toMatchObject({ to: l.email, subject: `Olivia M. cancelled request ${r.ref}` });
    expect(h.mail.outbox[0]?.text).toContain('Their reason: Plans changed.');
  });

  it('accepted: allowed until 23:59 the day before; at 00:00 Colombo on the preferred date → 409 past_cancel_deadline (AC6)', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const early = await seedRequest(h.prisma, {
      customer: c,
      provider: l,
      status: 'accepted',
      preferredDate: day(2),
    });
    const late = await seedRequest(h.prisma, {
      customer: c,
      provider: l,
      status: 'accepted',
      preferredDate: day(2),
    });
    const deadline = cancelDeadline(day(2)); // 00:00 Colombo on the preferred date
    h.clock.set(new Date(deadline.getTime() - 60_000));
    await cancel(c.auth, early.ref).expect(200);
    h.clock.set(deadline);
    const res = await cancel(c.auth, late.ref).expect(409);
    const err = ErrorEnvelope.parse(res.body).error;
    expect(err.code).toBe('INVALID_TRANSITION');
    expect(err.details).toEqual({ reason: 'past_cancel_deadline', status: 'accepted' });
    expect((await h.prisma.serviceRequest.findUniqueOrThrow({ where: { id: late.id } })).status).toBe(
      'accepted',
    );
  });

  it('final → 409 final_status; lapsed pending → 409 expired and canCancel false (D-5); other customer → 404', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const other = await createCustomer(h.prisma);
    const done = await seedRequest(h.prisma, {
      customer: c,
      provider: l,
      status: 'completed',
      preferredDate: day(0),
    });
    expect(ErrorEnvelope.parse((await cancel(c.auth, done.ref).expect(409)).body).error.details?.reason).toBe(
      'final_status',
    );
    const lapsed = await seedRequest(h.prisma, {
      customer: c,
      provider: l,
      createdAt: hoursBefore(80),
      preferredDate: day(10),
    });
    expect(
      ErrorEnvelope.parse((await cancel(c.auth, lapsed.ref).expect(409)).body).error.details?.reason,
    ).toBe('expired');
    const view = CustomerRequestView.parse(
      (await request(h.server).get(`/api/me/requests/${lapsed.ref}`).set(c.auth).expect(200)).body,
    );
    expect([view.status, view.canCancel]).toEqual(['pending', false]); // flips to expired at the next sweep
    const pending = await seedRequest(h.prisma, { customer: c, provider: l });
    await cancel(other.auth, pending.ref).expect(404);
  });

  it('a reason over 500 characters → 400 with the SPEC message', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    const res = await cancel(c.auth, r.ref, { reason: 'x'.repeat(501) }).expect(400);
    expect(ErrorEnvelope.parse(res.body).error.fieldErrors?.reason).toEqual([
      'Keep the reason under 500 characters.',
    ]);
  });
});

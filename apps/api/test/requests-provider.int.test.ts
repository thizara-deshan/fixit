import {
  CustomerRequestView,
  ErrorEnvelope,
  Me,
  ProviderDashboard,
  ProviderRequestList,
  ProviderRequestView,
} from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog, type Persona } from './providers';
import {
  createCustomer,
  day,
  hoursBefore,
  PRIVATE_ADDRESS_1,
  PRIVATE_ADDRESS_2,
  seedRequest,
} from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const inbox = async (l: Persona, query: Record<string, string> = {}) =>
  ProviderRequestList.parse(
    (await request(h.server).get('/api/me/provider/requests').query(query).set(l.auth).expect(200)).body,
  );
const act = (l: Persona, ref: string, action: 'accept' | 'decline', body: object = {}) =>
  request(h.server).post(`/api/me/provider/requests/${ref}/${action}`).set(l.auth).send(body);
const price = (l: Persona, ref: string, body: object) =>
  request(h.server).put(`/api/me/provider/requests/${ref}/agreed-price`).set(l.auth).send(body);

describe('GET /me/provider/requests (S21, D-8)', () => {
  it('Pending tab most urgent first; search sees only what the provider sees; counts after search', async () => {
    const l = await createListing(h.prisma);
    const olivia = await createCustomer(h.prisma, { fullName: 'Olivia Martinez' });
    const ama = await createCustomer(h.prisma, { fullName: 'Ama Perera' });
    const later = await seedRequest(h.prisma, {
      customer: olivia,
      provider: l,
      preferredDate: day(10),
      createdAt: hoursBefore(2),
    });
    const sooner = await seedRequest(h.prisma, { customer: ama, provider: l, preferredDate: day(2) });
    const accepted = await seedRequest(h.prisma, { customer: olivia, provider: l, status: 'accepted' });
    expect((await inbox(l, { status: 'pending' })).items.map((v) => v.ref)).toEqual([sooner.ref, later.ref]);
    const all = await inbox(l);
    expect(all.counts).toMatchObject({ all: 3, pending: 2, accepted: 1 });
    const byFullName = await inbox(l, { q: 'Martinez' }); // a pending row shows only "Olivia M."
    expect(byFullName.items.map((v) => v.ref)).toEqual([accepted.ref]);
    expect(byFullName.counts.all).toBe(1);
    expect((await inbox(l, { q: 'olivia m' })).items.map((v) => v.ref).sort()).toEqual(
      [accepted.ref, later.ref].sort(),
    );
    expect((await inbox(l, { q: sooner.ref })).items.map((v) => v.ref)).toEqual([sooner.ref]);
  });
  it("another provider's ref → 404 on the detail", async () => {
    const l = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const r = await seedRequest(h.prisma, { customer: await createCustomer(h.prisma), provider: l });
    await request(h.server).get(`/api/me/provider/requests/${r.ref}`).set(l.auth).expect(200);
    await request(h.server).get(`/api/me/provider/requests/${r.ref}`).set(other.auth).expect(404);
  });
});

describe('accept (A13, AC3)', () => {
  it('accept with LKR 6,500 → contact both ways; the customer is emailed with phone and price', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing', mobile: '+94771112233' });
    const c = await createCustomer(h.prisma, { fullName: 'Olivia Martinez' });
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    h.mail.clear();
    const v = ProviderRequestView.parse(
      (await act(l, r.ref, 'accept', { agreedPrice: 6500 }).expect(200)).body,
    );
    expect(v).toMatchObject({ status: 'accepted', agreedPrice: 6500, closedBy: null });
    expect(v.customer).toEqual({
      revealed: true,
      displayName: 'Olivia M.',
      fullName: 'Olivia Martinez',
      mobile: c.mobile,
      addressLine1: PRIVATE_ADDRESS_1,
      addressLine2: PRIVATE_ADDRESS_2,
    });
    expect(v.history.map((e) => [e.status, e.actor])).toEqual([
      ['pending', 'customer'],
      ['accepted', 'provider'],
    ]);
    expect(h.mail.outbox).toHaveLength(1);
    const mail = h.mail.outbox[0];
    expect(mail).toMatchObject({
      to: c.email,
      subject: `Bell & Sons Plumbing accepted your request ${r.ref}`,
    });
    expect(mail?.text).toContain('+94 77 111 2233');
    expect(mail?.text).toContain('LKR 6,500');
    const s15 = CustomerRequestView.parse(
      (await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200)).body,
    );
    expect([s15.provider.mobile, s15.agreedPrice]).toEqual(['+94771112233', 6500]);
  });

  it('another provider → 404; a lapsed pending → 409 expired; price 6.5 → 400 SPEC copy', async () => {
    const l = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    await act(other, r.ref, 'accept').expect(404);
    const bad = await act(l, r.ref, 'accept', { agreedPrice: 6.5 }).expect(400);
    expect(ErrorEnvelope.parse(bad.body).error.fieldErrors?.agreedPrice).toEqual([
      'Enter a whole amount in rupees, like 6500.',
    ]);
    const lapsed = await seedRequest(h.prisma, {
      customer: c,
      provider: l,
      createdAt: hoursBefore(80),
      preferredDate: day(10),
    });
    expect(ErrorEnvelope.parse((await act(l, lapsed.ref, 'accept').expect(409)).body).error.details).toEqual({
      reason: 'expired',
      status: 'pending',
    });
  });

  it('the New requests tile and the sidebar badge count drop after accepting (AC7)', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    const counts = async () => {
      const me = Me.parse((await request(h.server).get('/api/auth/me').set(l.auth).expect(200)).body);
      const d = ProviderDashboard.parse(
        (await request(h.server).get('/api/me/provider/dashboard').set(l.auth).expect(200)).body,
      );
      return [me.provider?.pendingRequestCount, d.stats.pending, d.stats.accepted];
    };
    expect(await counts()).toEqual([1, 1, 0]);
    await act(l, r.ref, 'accept').expect(200);
    expect(await counts()).toEqual([0, 0, 1]);
  });
});

describe('decline (A14)', () => {
  it('declines with a reason the customer sees; contact stays hidden; the customer is emailed', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing' });
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    h.mail.clear();
    const v = ProviderRequestView.parse(
      (await act(l, r.ref, 'decline', { reason: 'Fully booked that week.' }).expect(200)).body,
    );
    expect(v).toMatchObject({ status: 'declined', closedBy: 'provider', reason: 'Fully booked that week.' });
    expect(v.customer.revealed).toBe(false);
    expect(h.mail.outbox[0]).toMatchObject({
      to: c.email,
      subject: `Bell & Sons Plumbing declined your request ${r.ref}`,
    });
    expect(h.mail.outbox[0]?.text).toContain('Their reason: Fully booked that week.');
    const s15 = CustomerRequestView.parse(
      (await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200)).body,
    );
    expect([s15.status, s15.reason]).toEqual(['declined', 'Fully booked that week.']);
    await act(l, r.ref, 'decline').expect(409); // final now
  });
});

describe('PUT …/agreed-price (A15)', () => {
  it('sets and clears while accepted, the customer sees it, no email; pending → 409 invalid_transition', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    h.mail.clear();
    expect(
      ProviderRequestView.parse((await price(l, r.ref, { agreedPrice: 7000 }).expect(200)).body).agreedPrice,
    ).toBe(7000);
    const s15 = CustomerRequestView.parse(
      (await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200)).body,
    );
    expect(s15.agreedPrice).toBe(7000);
    expect(
      ProviderRequestView.parse((await price(l, r.ref, { agreedPrice: null }).expect(200)).body).agreedPrice,
    ).toBeNull();
    expect(h.mail.outbox).toHaveLength(0);
    expect(await h.prisma.requestStatusEvent.count({ where: { requestId: r.id } })).toBe(2); // no history row
    const p = await seedRequest(h.prisma, { customer: c, provider: l });
    expect(
      ErrorEnvelope.parse((await price(l, p.ref, { agreedPrice: 7000 }).expect(409)).body).error.details,
    ).toEqual({
      reason: 'invalid_transition',
      status: 'pending',
    });
  });
});

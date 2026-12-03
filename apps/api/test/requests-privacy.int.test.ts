import { ProviderRequestList, type RequestStatus } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog, type Persona } from './providers';
import {
  createCustomer,
  day,
  nextMobile,
  PRIVATE_ADDRESS_1,
  PRIVATE_ADDRESS_2,
  seedRequest,
  type Customer,
} from './requests';

const STATUSES: readonly RequestStatus[] = [
  'pending',
  'accepted',
  'declined',
  'cancelled',
  'expired',
  'completed',
];
const HIDDEN: readonly RequestStatus[] = ['pending', 'declined', 'cancelled', 'expired'];

let h: TestHarness;
let l: Persona;
let providerMobile: string;
let c: Customer;
const refs = new Map<RequestStatus, string>();

beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
  providerMobile = nextMobile();
  l = await createListing(h.prisma, { mobile: providerMobile });
  c = await createCustomer(h.prisma, { fullName: 'Priya Ranasinghe' });
  for (const status of STATUSES) {
    const r = await seedRequest(h.prisma, {
      customer: c,
      provider: l,
      status,
      preferredDate: status === 'completed' ? day(0) : day(3),
    });
    refs.set(status, r.ref);
  }
});
afterAll(async () => {
  await h.close();
});

const customerSecrets = (): string[] => [
  c.mobile,
  PRIVATE_ADDRESS_1,
  PRIVATE_ADDRESS_2,
  'Ranasinghe',
  c.email,
];
const refOf = (s: RequestStatus): string => {
  const ref = refs.get(s);
  if (ref === undefined) throw new Error(`no ${s} request`);
  return ref;
};

describe('ProviderRequestView privacy (AC1, §6.3)', () => {
  for (const status of STATUSES)
    it(`detail, ${status}`, async () => {
      const res = await request(h.server)
        .get(`/api/me/provider/requests/${refOf(status)}`)
        .set(l.auth)
        .expect(200);
      expect(res.text).not.toContain(c.email); // emails are never shown to the other party
      if (HIDDEN.includes(status))
        for (const s of customerSecrets()) expect(res.text, `${status} leaks ${s}`).not.toContain(s);
      else {
        expect(res.text).toContain(c.mobile);
        expect(res.text).toContain('Priya Ranasinghe');
      }
    });

  it('inbox list: hidden rows carry no contact', async () => {
    const list = ProviderRequestList.parse(
      (await request(h.server).get('/api/me/provider/requests').set(l.auth).expect(200)).body,
    );
    expect(list.items).toHaveLength(STATUSES.length);
    for (const item of list.items)
      if (HIDDEN.includes(item.status))
        for (const s of customerSecrets())
          expect(JSON.stringify(item), `${item.status} row leaks ${s}`).not.toContain(s);
  });

  it('a decline response is already private', async () => {
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    const res = await request(h.server)
      .post(`/api/me/provider/requests/${r.ref}/decline`)
      .set(l.auth)
      .send({})
      .expect(200);
    for (const s of customerSecrets()) expect(res.text).not.toContain(s);
  });

  it('search by full name finds no hidden row', async () => {
    const list = ProviderRequestList.parse(
      (
        await request(h.server)
          .get('/api/me/provider/requests')
          .query({ q: 'Ranasinghe' })
          .set(l.auth)
          .expect(200)
      ).body,
    );
    expect(list.items.map((v) => v.status).sort()).toEqual(['accepted', 'completed']);
  });
});

describe('CustomerRequestView privacy (AC1, §6.3)', () => {
  for (const status of STATUSES)
    it(`detail, ${status}`, async () => {
      const res = await request(h.server)
        .get(`/api/me/requests/${refOf(status)}`)
        .set(c.auth)
        .expect(200);
      expect(res.text).not.toContain(l.email);
      if (HIDDEN.includes(status))
        expect(res.text, `${status} leaks the provider mobile`).not.toContain(providerMobile);
      else expect(res.text).toContain(providerMobile);
    });

  it('list: only accepted/completed rows carry the provider mobile', async () => {
    const res = await request(h.server).get('/api/me/requests').set(c.auth).expect(200);
    const body = res.body as { items: { status: RequestStatus; provider: { mobile: string | null } }[] };
    for (const item of body.items)
      expect(item.provider.mobile).toBe(HIDDEN.includes(item.status) ? null : providerMobile);
  });
});

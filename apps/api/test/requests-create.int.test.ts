import { CustomerRequestView, Eligibility, ErrorEnvelope, expiresAt } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mailDay } from '../src/infra/mail/templates/requests';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createDraft, createListing, seedProviderCatalog, type Persona } from './providers';
import { createBody, createCustomer, day, seedRequest, TODAY } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

type Auth = { Authorization: string };
const post = (auth: Auth, body: Record<string, unknown>) =>
  request(h.server).post('/api/me/requests').set(auth).send(body);
const ruleOf = (body: unknown) => ErrorEnvelope.parse(body).error.details?.rule;

describe('POST /me/requests (A11)', () => {
  it('creates Pending FX-2062 with snapshot, deadline and history; saves the mobile; emails the provider (AC3)', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing' });
    const c = await createCustomer(h.prisma, { mobile: null });
    h.mail.clear();
    const res = await post(
      c.auth,
      await createBody(h.prisma, l.providerId, { mobile: '077 123 4567', addressLine2: '' }),
    ).expect(200);
    const v = CustomerRequestView.parse(res.body);
    expect(v.ref).toBe('FX-2062'); // first nextval after resetDb (ARCH §7.5)
    expect(v).toMatchObject({
      status: 'pending',
      preferredDate: day(3),
      slot: 'morning',
      agreedPrice: null,
      addressLine2: null,
      customerMobile: '+94771234567',
      canCancel: true,
      review: null,
    });
    expect(v.town.id).toBe('colombo');
    expect(v.service).toEqual({ name: 'Leak repair', price: 2500, unit: 'per_hour' });
    expect(v.expiresAt).toBe(expiresAt(TEST_NOW, day(3)).toISOString()); // BR-31
    expect(v.history).toEqual([
      { status: 'pending', at: TEST_NOW.toISOString(), actor: 'customer', actorName: null, reason: null },
    ]);
    expect(v.provider).toMatchObject({
      id: l.providerId,
      businessName: 'Bell & Sons Plumbing',
      listed: true,
      mobile: null,
    });
    expect((await h.prisma.user.findUniqueOrThrow({ where: { id: c.id } })).mobile).toBe('+94771234567'); // BR-23
    expect(h.mail.outbox).toHaveLength(1);
    const mail = h.mail.outbox[0];
    expect(mail?.to).toBe(l.email);
    expect(mail?.subject).toBe(`New request FX-2062: Leak repair on ${mailDay(day(3))}`);
    expect(mail?.text).toContain('Olivia M.');
    expect(mail?.text).not.toContain('42 Galle Road'); // pending: no address for the provider (§6.3)
    expect(mail?.text).toContain('http://localhost:5173/dashboard/requests/FX-2062');
  });

  it('own listing → 422 own_listing (AC6, BR-16)', async () => {
    const l = await createListing(h.prisma);
    const res = await post(l.auth, await createBody(h.prisma, l.providerId)).expect(422);
    expect(ruleOf(res.body)).toBe('own_listing');
  });

  it('town not served → 422 town_not_served (AC6)', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const res = await post(
      c.auth,
      await createBody(h.prisma, l.providerId, { townId: 'dehiwala-mount-lavinia' }),
    ).expect(422);
    expect(ruleOf(res.body)).toBe('town_not_served');
  });

  it("another listing's service → 422 service_not_offered", async () => {
    const l = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const foreign = await createBody(h.prisma, other.providerId);
    const res = await post(
      c.auth,
      await createBody(h.prisma, l.providerId, { serviceId: foreign.serviceId }),
    ).expect(422);
    expect(ruleOf(res.body)).toBe('service_not_offered');
  });

  it('paused → provider_paused; draft or unknown → provider_unavailable', async () => {
    const c = await createCustomer(h.prisma);
    const paused = await createListing(h.prisma);
    await h.prisma.providerProfile.update({ where: { id: paused.providerId }, data: { paused: true } });
    expect(ruleOf((await post(c.auth, await createBody(h.prisma, paused.providerId)).expect(422)).body)).toBe(
      'provider_paused',
    );
    const draft = await createDraft(h.prisma, { step: 5 });
    expect(ruleOf((await post(c.auth, await createBody(h.prisma, draft.providerId)).expect(422)).body)).toBe(
      'provider_unavailable',
    );
    const unknown = { ...(await createBody(h.prisma, paused.providerId)), providerId: 'nope' };
    expect(ruleOf((await post(c.auth, unknown).expect(422)).body)).toBe('provider_unavailable');
  });

  it('unconfirmed email → email_unconfirmed; no mobile anywhere → mobile_missing', async () => {
    const l = await createListing(h.prisma);
    const unconfirmed = await createCustomer(h.prisma, { confirmed: false });
    expect(
      ruleOf((await post(unconfirmed.auth, await createBody(h.prisma, l.providerId)).expect(422)).body),
    ).toBe('email_unconfirmed');
    const noMobile = await createCustomer(h.prisma, { mobile: null });
    expect(
      ruleOf((await post(noMobile.auth, await createBody(h.prisma, l.providerId)).expect(422)).body),
    ).toBe('mobile_missing');
  });

  it('BR-33: an open request with this provider → open_with_provider + ref; 5 open → open_limit_reached', async () => {
    const c = await createCustomer(h.prisma);
    const listings: Persona[] = [];
    for (let i = 0; i < 6; i++) listings.push(await createListing(h.prisma));
    const [first, ...rest] = listings;
    if (first === undefined) throw new Error('no listing');
    const open = await seedRequest(h.prisma, { customer: c, provider: first });
    const again = await post(c.auth, await createBody(h.prisma, first.providerId)).expect(422);
    expect(ErrorEnvelope.parse(again.body).error.details).toEqual({
      rule: 'open_with_provider',
      ref: open.ref,
    });
    for (const l of rest.slice(0, 4))
      await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    const sixth = rest[4];
    if (sixth === undefined) throw new Error('no sixth listing');
    expect(ruleOf((await post(c.auth, await createBody(h.prisma, sixth.providerId)).expect(422)).body)).toBe(
      'open_limit_reached',
    );
  });

  it('date tomorrow−1 or past +60 → 422 date_out_of_window (AC6 via decision 004, D-4); malformed → 400', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    for (const preferredDate of [TODAY, day(61)])
      expect(
        ruleOf(
          (await post(c.auth, await createBody(h.prisma, l.providerId, { preferredDate })).expect(422)).body,
        ),
      ).toBe('date_out_of_window');
    const bad = await post(
      c.auth,
      await createBody(h.prisma, l.providerId, { preferredDate: '2026-13-01' }),
    ).expect(400);
    expect(ErrorEnvelope.parse(bad.body).error.fieldErrors?.preferredDate).toBeDefined();
    const empty = await post(c.auth, await createBody(h.prisma, l.providerId, { preferredDate: '' })).expect(
      400,
    );
    expect(ErrorEnvelope.parse(empty.body).error.fieldErrors?.preferredDate).toEqual(['Choose a date.']);
  });

  it('body errors use the SPEC copy (400)', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const res = await post(c.auth, {
      providerId: l.providerId,
      serviceId: '',
      description: 'too short',
    }).expect(400);
    const fe = ErrorEnvelope.parse(res.body).error.fieldErrors;
    expect(fe?.serviceId).toEqual(['Choose a service.']);
    expect(fe?.description).toEqual(['Describe the job in at least 20 characters.']);
  });
});

describe('GET /me/request-eligibility/:providerId (F-14, S3.E7)', () => {
  const eligibility = async (auth: Auth, providerId: string) =>
    Eligibility.parse(
      (await request(h.server).get(`/api/me/request-eligibility/${providerId}`).set(auth).expect(200)).body,
    );

  it('ok · own_listing · provider_paused · provider_unavailable · email_unconfirmed', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    expect(await eligibility(c.auth, l.providerId)).toEqual({ state: 'ok' });
    expect(await eligibility(l.auth, l.providerId)).toEqual({ state: 'own_listing' });
    expect(await eligibility(c.auth, 'nope')).toEqual({ state: 'provider_unavailable' });
    const unconfirmed = await createCustomer(h.prisma, { confirmed: false });
    expect(await eligibility(unconfirmed.auth, l.providerId)).toEqual({ state: 'email_unconfirmed' });
    await h.prisma.providerProfile.update({ where: { id: l.providerId }, data: { paused: true } });
    expect(await eligibility(c.auth, l.providerId)).toEqual({ state: 'provider_paused' });
  });

  it('open_with_provider carries the ref; 5 open → open_limit_reached', async () => {
    const c = await createCustomer(h.prisma);
    const target = await createListing(h.prisma);
    const open = await seedRequest(h.prisma, { customer: c, provider: target });
    expect(await eligibility(c.auth, target.providerId)).toEqual({
      state: 'open_with_provider',
      ref: open.ref,
    });
    for (let i = 0; i < 4; i++)
      await seedRequest(h.prisma, { customer: c, provider: await createListing(h.prisma) });
    expect(await eligibility(c.auth, (await createListing(h.prisma)).providerId)).toEqual({
      state: 'open_limit_reached',
    });
  });
});

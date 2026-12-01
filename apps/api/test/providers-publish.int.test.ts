import { DiscoverResult, Me, OwnProvider, ProviderPublicProfile } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser, errorOf } from './auth-helpers';
import { resetDb } from './db';
import { authAs, createDraft, createListing, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const publish = (auth: { Authorization: string }) =>
  request(h.server).post('/api/me/provider/publish').set(auth);

describe('POST /me/provider/publish (A22)', () => {
  it('publishes: listed in Discover as not verified, starting price set, role provider (AC2)', async () => {
    const d = await createDraft(h.prisma, { step: 5 });
    await h.prisma.providerProfile.update({
      where: { id: d.providerId },
      data: { businessName: 'Quokka Electricals' },
    });
    const o = OwnProvider.parse((await publish(d.auth).expect(200)).body);
    expect(o).toMatchObject({
      onboarding: { complete: true, step: 5 },
      publishedAt: TEST_NOW.toISOString(),
      verificationStatus: 'not_submitted',
      startingPrice: { amount: 3000, unit: 'per_visit' },
    });
    const found = DiscoverResult.parse(
      (await request(h.server).get('/api/providers').query({ q: 'quokka' }).expect(200)).body,
    );
    expect(found.items.map((c) => [c.id, c.verified])).toEqual([[d.providerId, false]]);
    const profile = ProviderPublicProfile.parse(
      (await request(h.server).get(`/api/providers/${d.providerId}`).expect(200)).body,
    );
    expect(profile.verified).toBe(false);
    const me = Me.parse((await request(h.server).get('/api/auth/me').set(d.auth).expect(200)).body);
    expect(me.roles).toEqual(['customer', 'provider']);
  });
  it('incomplete draft → 422 onboarding_incomplete', async () => {
    const d = await createDraft(h.prisma, { step: 4 });
    expect(errorOf(await publish(d.auth).expect(422)).details?.rule).toBe('onboarding_incomplete');
  });
  it('no mobile → 422 mobile_missing (BR-23, AC7)', async () => {
    const d = await createDraft(h.prisma, { step: 5, mobile: null });
    expect(errorOf(await publish(d.auth).expect(422)).details?.rule).toBe('mobile_missing');
  });
  it('unconfirmed → 422 email_unconfirmed (AC7)', async () => {
    const d = await createDraft(h.prisma, { step: 5, confirmed: false });
    expect(errorOf(await publish(d.auth).expect(422)).details?.rule).toBe('email_unconfirmed');
  });
  it('already published → 409 already_in_state; never started → 404', async () => {
    const l = await createListing(h.prisma);
    expect(errorOf(await publish(l.auth).expect(409)).details?.rule).toBe('already_in_state');
    const u = await createUser(h.prisma);
    await publish(authAs(u.id)).expect(404);
  });
});

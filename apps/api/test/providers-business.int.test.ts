import { DiscoverResult, ProviderPublicProfile, UpdateBusinessResult } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { errorOf } from './auth-helpers';
import { resetDb } from './db';
import { createListing, LISTING_BIO, seedProviderCatalog, type Persona } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const patch = (p: Persona, body: object) =>
  request(h.server).patch('/api/me/provider/business').set(p.auth).send(body);
const card = { bio: LISTING_BIO, yearsExperience: 8, categoryId: 'plumbing' };
const subsOf = (providerId: string) =>
  h.prisma.verificationSubmission.findMany({
    where: { providerId },
    orderBy: { attempt: 'asc' },
    include: { documents: { orderBy: { type: 'asc' } } },
  });

describe('PATCH /me/provider/business (A23, BR-21)', () => {
  it('verified rename → badge removed, attempt 2 re-uses the approved documents, email sent (AC5)', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing', verified: true });
    h.mail.clear();
    const r = UpdateBusinessResult.parse(
      (await patch(l, { ...card, businessName: 'Bell Plumbing Co' }).expect(200)).body,
    );
    expect(r.reverification).toBe('business_name');
    expect(r.provider).toMatchObject({
      verificationStatus: 'pending_review',
      verifiedAt: null,
      reverificationReason: 'business_name',
      businessName: 'Bell Plumbing Co',
    });
    const profile = ProviderPublicProfile.parse(
      (await request(h.server).get(`/api/providers/${l.providerId}`).expect(200)).body,
    );
    expect(profile.verified).toBe(false);
    const [first, second] = await subsOf(l.providerId);
    expect([second?.attempt, second?.trigger, second?.status]).toEqual([
      2,
      'business_name',
      'pending_review',
    ]);
    expect(second?.documents.map((d) => d.storageKey)).toEqual(first?.documents.map((d) => d.storageKey));
    expect(h.mail.outbox.map((m) => [m.to, m.subject])).toEqual([
      [l.email, "We're checking your documents again"],
    ]);
    const hits = DiscoverResult.parse(
      (await request(h.server).get('/api/providers').query({ q: 'bell plumbing co' }).expect(200)).body,
    );
    expect(hits.items.map((c) => c.id)).toEqual([l.providerId]); // searchText follows the name (D-3)
  });
  it('verified category change → category', async () => {
    const k = await createListing(h.prisma, { businessName: 'Keep Name Ltd', verified: true });
    const r2 = UpdateBusinessResult.parse(
      (await patch(k, { ...card, businessName: 'Keep Name Ltd', categoryId: 'handyman' }).expect(200)).body,
    );
    expect(r2.reverification).toBe('category');
    expect(r2.provider.category?.id).toBe('handyman');
  });
  it('bio-only change while verified keeps the badge and sends nothing', async () => {
    const l = await createListing(h.prisma, { businessName: 'Calm Plumbing', verified: true });
    h.mail.clear();
    const r = UpdateBusinessResult.parse(
      (
        await patch(l, {
          ...card,
          businessName: 'Calm Plumbing',
          bio: 'A brand new bio that is long enough to save.',
        }).expect(200)
      ).body,
    );
    expect([r.reverification, r.provider.verificationStatus]).toEqual([null, 'verified']);
    expect(h.mail.outbox).toEqual([]);
  });
  it('rename while not_submitted or pending_review changes nothing else (AC5, decision 006)', async () => {
    for (const status of ['not_submitted', 'pending_review'] as const) {
      const l = await createListing(h.prisma);
      await h.prisma.providerProfile.update({
        where: { id: l.providerId },
        data: { verificationStatus: status },
      });
      h.mail.clear();
      const r = UpdateBusinessResult.parse(
        (await patch(l, { ...card, businessName: `Renamed ${status}` }).expect(200)).body,
      );
      expect([r.reverification, r.provider.verificationStatus]).toEqual([null, status]);
      expect(await subsOf(l.providerId)).toEqual([]);
      expect(h.mail.outbox).toEqual([]);
    }
  });
  it('hidden category → 400; SPEC copy for bad fields', async () => {
    const l = await createListing(h.prisma);
    await h.prisma.category.update({ where: { id: 'gardening' }, data: { active: false } });
    expect(
      errorOf(await patch(l, { ...card, businessName: 'X Co', categoryId: 'gardening' }).expect(400))
        .fieldErrors?.categoryId,
    ).toEqual(['Choose a category.']);
    await h.prisma.category.update({ where: { id: 'gardening' }, data: { active: true } });
    expect(
      errorOf(await patch(l, { ...card, businessName: 'X Co', bio: 'short' }).expect(400)).fieldErrors?.bio,
    ).toEqual(['Tell customers about your business in at least 30 characters.']);
  });
});

import { ProviderDashboard } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { createUser } from './auth-helpers';
import { resetDb } from './db';
import { addRequest, createDraft, createListing, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('GET /me/provider/dashboard (S20, AC6)', () => {
  it('counts from request rows; month boundary in Colombo time; lapsed pending excluded', async () => {
    const l = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const c = await createUser(h.prisma, { mobile: '+94771234567' });
    await addRequest(h.prisma, l.providerId, c.id, 'pending'); // expires 2026-11-24 → counted
    await addRequest(h.prisma, l.providerId, c.id, 'pending', {
      expiresAt: new Date('2026-11-21T00:00:00.000Z'),
    }); // lapsed (D-12)
    await addRequest(h.prisma, l.providerId, c.id, 'accepted');
    await addRequest(h.prisma, l.providerId, c.id, 'accepted');
    await addRequest(h.prisma, l.providerId, c.id, 'completed', {
      completedAt: new Date('2026-10-31T19:00:00.000Z'),
    }); // 1 Nov 00:30 Colombo → this month
    await addRequest(h.prisma, l.providerId, c.id, 'completed', {
      completedAt: new Date('2026-10-31T18:00:00.000Z'),
    }); // 31 Oct 23:30 Colombo → last month
    await addRequest(h.prisma, l.providerId, c.id, 'declined');
    await addRequest(h.prisma, other.providerId, c.id, 'pending'); // someone else's
    await h.prisma.providerProfile.update({
      where: { id: l.providerId },
      data: { ratingAvg: 4.5, reviewCount: 2 },
    });
    const d = ProviderDashboard.parse(
      (await request(h.server).get('/api/me/provider/dashboard').set(l.auth).expect(200)).body,
    );
    expect(d.stats).toEqual({ pending: 1, accepted: 2, completedThisMonth: 1, rating: 4.5, reviewCount: 2 });
    expect(d.services.map((s) => s.name)).toEqual(['Leak repair']);
    expect(d.checklist).toBeNull();
  });
  it('no reviews → rating null ("New")', async () => {
    const l = await createListing(h.prisma);
    const d = ProviderDashboard.parse(
      (await request(h.server).get('/api/me/provider/dashboard').set(l.auth).expect(200)).body,
    );
    expect(d.stats).toEqual({ pending: 0, accepted: 0, completedThisMonth: 0, rating: null, reviewCount: 0 });
  });
  it('a draft owner is not a provider → 403', async () => {
    const d = await createDraft(h.prisma, { step: 5 });
    await request(h.server).get('/api/me/provider/dashboard').set(d.auth).expect(403);
  });
});

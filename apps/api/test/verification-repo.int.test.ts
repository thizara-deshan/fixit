import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nextAttempt, requeueForReverification } from '../src/modules/providers/verification.repo';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('verification.repo', () => {
  it('requeue: attempt n+1 with copies of the approved documents (same keys) (BR-21)', async () => {
    const l = await createListing(h.prisma, { verified: true });
    await h.prisma.$transaction((tx) =>
      requeueForReverification(tx, l.providerId, 'business_name', TEST_NOW),
    );
    const subs = await h.prisma.verificationSubmission.findMany({
      where: { providerId: l.providerId },
      orderBy: { attempt: 'asc' },
      include: { documents: { orderBy: { type: 'asc' } } },
    });
    expect(subs.map((s) => [s.attempt, s.status, s.trigger])).toEqual([
      [1, 'approved', 'provider'],
      [2, 'pending_review', 'business_name'],
    ]);
    const [first, second] = subs;
    expect(second?.documents.map((d) => d.storageKey)).toEqual(first?.documents.map((d) => d.storageKey));
    expect(second?.documents.every((d) => d.id !== first?.documents[0]?.id)).toBe(true);
    const p = await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: l.providerId } });
    expect([p.verificationStatus, p.verifiedAt, p.reverificationReason]).toEqual([
      'pending_review',
      null,
      'business_name',
    ]);
  });
  it('nextAttempt starts at 1', async () => {
    const l = await createListing(h.prisma);
    expect(await h.prisma.$transaction((tx) => nextAttempt(tx, l.providerId))).toBe(1);
  });
});

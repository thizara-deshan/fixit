import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyStatus, loadMachine, lockRequest, nextRequestRef } from '../src/modules/requests/request.repo';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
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

describe('request.repo', () => {
  it('nextRequestRef counts from FX-2062 (ARCH §7.5)', async () => {
    const refs = await h.prisma.$transaction(async (tx) => [
      await nextRequestRef(tx),
      await nextRequestRef(tx),
    ]);
    expect(refs).toEqual(['FX-2062', 'FX-2063']);
  });
  it('lockRequest finds a request only for its own customer or provider', async () => {
    const l = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    const found = await h.prisma.$transaction(async (tx) => [
      await lockRequest(tx, r.ref, { customerId: c.id }),
      await lockRequest(tx, r.ref, { providerId: l.providerId }),
      await lockRequest(tx, r.ref, { customerId: l.userId }),
      await lockRequest(tx, r.ref, { providerId: other.providerId }),
      await lockRequest(tx, 'not-a-ref', { customerId: c.id }),
    ]);
    expect(found).toEqual([r.id, r.id, null, null, null]);
  });
  it('loadMachine reads the state-machine fields', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, preferredDate: day(3) });
    const m = await h.prisma.$transaction((tx) => loadMachine(tx, r.id));
    expect(m).toMatchObject({
      status: 'pending',
      customerId: c.id,
      providerUserId: l.userId,
      preferredDate: day(3),
    });
  });
  it('applyStatus writes status, closedBy, reason, timestamps and one event', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, {
      customer: c,
      provider: l,
      status: 'accepted',
      preferredDate: day(0),
    });
    await h.prisma.$transaction((tx) =>
      applyStatus(tx, r.id, {
        to: 'completed',
        actor: 'provider',
        actorUserId: l.userId,
        now: TEST_NOW,
        agreedPrice: 7000,
      }),
    );
    const row = await h.prisma.serviceRequest.findUniqueOrThrow({
      where: { id: r.id },
      include: { events: { orderBy: { at: 'asc' } } },
    });
    expect(row).toMatchObject({ status: 'completed', closedBy: 'provider', agreedPrice: 7000, reason: null });
    expect(row.completedAt?.toISOString()).toBe(TEST_NOW.toISOString());
    expect(row.updatedAt.toISOString()).toBe(TEST_NOW.toISOString());
    expect(row.events.map((e) => [e.status, e.actor, e.actorUserId])).toEqual([
      ['pending', 'customer', c.id],
      ['accepted', 'provider', l.userId],
      ['completed', 'provider', l.userId],
    ]);
  });
});

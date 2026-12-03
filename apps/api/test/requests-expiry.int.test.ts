import { randomUUID } from 'node:crypto';
import { CustomerRequestView, ProviderRequestView } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EXPIRY_BATCH, ExpiryJob } from '../src/modules/requests/expiry.job';
import { ExpiryScheduler } from '../src/modules/requests/expiry.scheduler';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer, day, hoursBefore, seedRequest } from './requests';

let h: TestHarness;
let job: ExpiryJob;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
  job = h.app.get(ExpiryJob);
});
afterEach(() => {
  h.clock.set(TEST_NOW);
});
afterAll(async () => {
  await h.close();
});

describe('ExpiryJob.run (AC5, A17)', () => {
  it('ENABLE_JOBS=false: no scheduler in tests (ARCH §9.2)', () => {
    expect(() => h.app.get(ExpiryScheduler)).toThrow();
  });

  it('expires a due pending request with a system event, emails both; a second run changes nothing', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const due = await seedRequest(h.prisma, { customer: c, provider: l, preferredDate: day(3) });
    const notDue = await seedRequest(h.prisma, {
      customer: c,
      provider: l,
      preferredDate: day(20),
      createdAt: TEST_NOW,
    });
    const accepted = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    const at = (await h.prisma.serviceRequest.findUniqueOrThrow({ where: { id: due.id } })).expiresAt;
    h.clock.set(at);
    h.mail.clear();
    expect((await job.run(h.clock.now())).expired).toBe(1);
    const row = await h.prisma.serviceRequest.findUniqueOrThrow({
      where: { id: due.id },
      include: { events: { orderBy: { at: 'asc' } } },
    });
    expect(row).toMatchObject({ status: 'expired', closedBy: 'system', reason: null });
    expect(row.updatedAt.toISOString()).toBe(at.toISOString());
    expect(row.events.at(-1)).toMatchObject({ status: 'expired', actor: 'system', actorUserId: null });
    expect(h.mail.outbox.map((m) => [m.to, m.subject])).toEqual([
      [c.email, `Request ${due.ref} expired`],
      [l.email, `Request ${due.ref} expired`],
    ]);
    const statuses = await h.prisma.serviceRequest.findMany({
      where: { id: { in: [notDue.id, accepted.id] } },
      select: { status: true },
      orderBy: { ref: 'asc' },
    });
    expect(statuses.map((s) => s.status)).toEqual(['pending', 'accepted']);

    h.mail.clear();
    expect((await job.run(h.clock.now())).expired).toBe(0);
    expect(h.mail.outbox).toHaveLength(0);
    expect(await h.prisma.requestStatusEvent.count({ where: { requestId: due.id } })).toBe(2);

    const s15 = CustomerRequestView.parse(
      (await request(h.server).get(`/api/me/requests/${due.ref}`).set(c.auth).expect(200)).body,
    );
    expect([s15.status, s15.canCancel, s15.provider.mobile]).toEqual(['expired', false, null]);
    const s22 = ProviderRequestView.parse(
      (await request(h.server).get(`/api/me/provider/requests/${due.ref}`).set(l.auth).expect(200)).body,
    );
    expect([s22.status, s22.customer.revealed]).toEqual(['expired', false]);
  });

  it('1 ms before expiresAt nothing happens', async () => {
    const l = await createListing(h.prisma);
    const r = await seedRequest(h.prisma, {
      customer: await createCustomer(h.prisma),
      provider: l,
      preferredDate: day(3),
    });
    const at = (await h.prisma.serviceRequest.findUniqueOrThrow({ where: { id: r.id } })).expiresAt;
    h.clock.set(new Date(at.getTime() - 1));
    await job.run(h.clock.now());
    expect((await h.prisma.serviceRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('pending');
  });

  it(`expires at most ${String(EXPIRY_BATCH)} per run`, async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    await h.prisma.serviceRequest.updateMany({ where: { status: 'pending' }, data: { status: 'cancelled' } }); // only the batch below is due
    await h.prisma.serviceRequest.createMany({
      data: Array.from({ length: EXPIRY_BATCH + 1 }, (_, i) => ({
        ref: `FX-${String(50_000 + i)}`,
        customerId: c.id,
        providerId: l.providerId,
        serviceName: 'Leak repair',
        servicePrice: 2500,
        serviceUnit: 'per_hour' as const,
        preferredDate: new Date(`${day(3)}T00:00:00.000Z`),
        slot: 'morning' as const,
        townId: 'colombo',
        addressLine1: '42 Private Lane',
        description: 'Batch request for the expiry limit.',
        customerMobile: c.mobile,
        status: 'pending' as const,
        expiresAt: hoursBefore(1),
        createdAt: hoursBefore(73),
        updatedAt: hoursBefore(73),
      })),
    });
    expect((await job.run(TEST_NOW)).expired).toBe(EXPIRY_BATCH);
    expect((await job.run(TEST_NOW)).expired).toBe(1);
  });

  it('deletes refresh tokens past their expiry and keeps live ones', async () => {
    const c = await createCustomer(h.prisma);
    const token = (expiresAt: Date) => ({
      userId: c.id,
      familyId: randomUUID(),
      tokenHash: randomUUID(),
      expiresAt,
    });
    await h.prisma.refreshToken.createMany({
      data: [token(hoursBefore(1)), token(new Date(TEST_NOW.getTime() + 3_600_000))],
    });
    const r = await job.run(TEST_NOW);
    expect(r.refreshTokensDeleted).toBeGreaterThanOrEqual(1);
    expect(await h.prisma.refreshToken.count({ where: { userId: c.id } })).toBe(1);
  });
});

import { Logger } from '@nestjs/common';
import { CustomerRequestView } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ExpiryJob } from '../src/modules/requests/expiry.job';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createBody, createCustomer, hoursBefore, day, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await h.close();
});

describe('mail failures (AC8, D8)', () => {
  it('create and accept succeed and log when the transport throws', async () => {
    const send = vi.spyOn(h.mail, 'send').mockRejectedValue(new Error('smtp down'));
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const v = CustomerRequestView.parse(
      (
        await request(h.server)
          .post('/api/me/requests')
          .set(c.auth)
          .send(await createBody(h.prisma, l.providerId))
          .expect(200)
      ).body,
    );
    await request(h.server)
      .post(`/api/me/provider/requests/${v.ref}/accept`)
      .set(l.auth)
      .send({})
      .expect(200);
    expect(send).toHaveBeenCalledTimes(2);
    expect((await h.prisma.serviceRequest.findUniqueOrThrow({ where: { ref: v.ref } })).status).toBe(
      'accepted',
    );
    const messages = logged.mock.calls.map((args) => String(args[0]));
    expect(messages.some((m) => m.includes('request_new email failed: smtp down'))).toBe(true);
    expect(messages.some((m) => m.includes('request_accepted email failed: smtp down'))).toBe(true);
  });

  it('the expiry job still expires when the transport throws', async () => {
    vi.spyOn(h.mail, 'send').mockRejectedValue(new Error('smtp down'));
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const l = await createListing(h.prisma);
    const r = await seedRequest(h.prisma, {
      customer: await createCustomer(h.prisma),
      provider: l,
      createdAt: hoursBefore(80),
      preferredDate: day(10),
    });
    expect((await h.app.get(ExpiryJob).run(TEST_NOW)).expired).toBeGreaterThanOrEqual(1);
    expect((await h.prisma.serviceRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('expired');
  });
});

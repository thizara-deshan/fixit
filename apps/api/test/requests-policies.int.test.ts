import { CreateRequestBody } from '@fixit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gatherCreateInputs, gatherEligibility } from '../src/modules/requests/requests.policies';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createDraft, createListing, seedProviderCatalog } from './providers';
import { createBody, createCustomer, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('requests.policies', () => {
  it('gathers listing, services, areas, open requests and the chosen service', async () => {
    const l = await createListing(h.prisma, { otherTownIds: ['dehiwala-mount-lavinia'] });
    const c = await createCustomer(h.prisma);
    const open = await seedRequest(h.prisma, { customer: c, provider: l });
    const body = CreateRequestBody.parse(await createBody(h.prisma, l.providerId));
    const inputs = await h.prisma.$transaction((tx) => gatherCreateInputs(tx, c.id, body, TEST_NOW));
    expect(inputs.context.provider).toMatchObject({ userId: l.userId, listed: true, paused: false });
    expect([...inputs.context.provider.townIds].sort()).toEqual(['colombo', 'dehiwala-mount-lavinia']);
    expect(inputs.context).toMatchObject({ openTotal: 1, openWithProviderRef: open.ref });
    expect(inputs.context.customer).toEqual({ id: c.id, emailConfirmed: true, hasMobile: true });
    expect(inputs.service).toMatchObject({
      id: body.serviceId,
      name: 'Leak repair',
      price: 2500,
      unit: 'per_hour',
    });
    expect(inputs.profileMobile).toBe(c.mobile);
  });
  it('a draft is not listed; an unknown provider gathers as unavailable', async () => {
    const d = await createDraft(h.prisma, { step: 5 });
    const c = await createCustomer(h.prisma);
    const draftBody = CreateRequestBody.parse({ ...(await createBody(h.prisma, d.providerId)) });
    const draft = await h.prisma.$transaction((tx) => gatherCreateInputs(tx, c.id, draftBody, TEST_NOW));
    expect(draft.context.provider.listed).toBe(false);
    const unknown = await h.prisma.$transaction((tx) =>
      gatherCreateInputs(tx, c.id, { ...draftBody, providerId: 'nope' }, TEST_NOW),
    );
    expect(unknown.context.provider).toEqual({
      userId: '',
      listed: false,
      paused: false,
      serviceIds: [],
      townIds: [],
    });
    expect(unknown.service).toBeNull();
  });
  it('gatherEligibility: malformed or unknown id → provider null; open requests listed', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    const viewer = { userId: c.id, isAdmin: false, emailConfirmed: true };
    expect((await gatherEligibility(h.prisma, viewer, 'bad id!')).provider).toBeNull();
    expect((await gatherEligibility(h.prisma, viewer, 'unknown')).provider).toBeNull();
    const e = await gatherEligibility(h.prisma, viewer, l.providerId);
    expect(e.provider).toEqual({ id: l.providerId, userId: l.userId, paused: false, listed: true });
    expect(e.openRequests).toHaveLength(1);
  });
});

import { OwnProvider } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { createUser, errorOf } from './auth-helpers';
import { resetDb } from './db';
import { authAs, createDraft, createListing, LISTING_BIO, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const STEP1 = { businessName: 'Zephyr Electricals', bio: LISTING_BIO, yearsExperience: 6 };
const put = (auth: { Authorization: string }, step: number | string, body: unknown) =>
  request(h.server)
    .put(`/api/me/provider/onboarding/${String(step)}`)
    .set(auth)
    .send(body as object);

describe('PUT /me/provider/onboarding/:step (A21)', () => {
  it('step 1 creates the draft, steps 2–4 advance, and it resumes after an API restart (AC2)', async () => {
    const u = await createUser(h.prisma, { mobile: '+94771234567' });
    const auth = authAs(u.id);
    const s1 = OwnProvider.parse((await put(auth, 1, STEP1).expect(200)).body);
    expect(s1).toMatchObject({
      businessName: 'Zephyr Electricals',
      onboarding: { complete: false, step: 2 },
    });
    await put(auth, 2, { categoryId: 'electrical' }).expect(200);
    await put(auth, 3, {
      services: [
        { name: 'Fan install', price: 3000, unit: 'per_visit' },
        { name: 'Rewiring', price: 2000, unit: 'per_hour' },
      ],
    }).expect(200);

    await h.close();
    h = await createTestApp(); // same database, new process state

    const me = OwnProvider.parse(
      (await request(h.server).get('/api/me/provider').set(auth).expect(200)).body,
    );
    expect(me.onboarding.step).toBe(4);
    expect(me.category?.id).toBe('electrical');
    expect(me.services.map((s) => s.name)).toEqual(['Fan install', 'Rewiring']);
    const s4 = OwnProvider.parse(
      (await put(auth, 4, { baseTownId: 'colombo', otherTownIds: ['colombo', 'maharagama'] }).expect(200))
        .body,
    );
    expect(s4.baseTown?.id).toBe('colombo');
    expect(s4.otherTowns.map((t) => t.id)).toEqual(['maharagama']);
    expect(s4.onboarding).toEqual({ complete: false, step: 5 });
    const row = await h.prisma.providerProfile.findFirstOrThrow({ where: { userId: u.id } });
    expect(row.searchText).toBe('zephyr electricals electrical fan install rewiring'); // D-3
  });
  it('re-saving an earlier step keeps the furthest step', async () => {
    const d = await createDraft(h.prisma, { step: 4 });
    expect(OwnProvider.parse((await put(d.auth, 1, STEP1).expect(200)).body).onboarding.step).toBe(4);
  });
  it('GET before starting → 404', async () => {
    const u = await createUser(h.prisma);
    await request(h.server).get('/api/me/provider').set(authAs(u.id)).expect(404);
  });
  it('unconfirmed email → 422 email_unconfirmed', async () => {
    const u = await createUser(h.prisma, { confirmed: false });
    expect(errorOf(await put(authAs(u.id), 1, STEP1).expect(422)).details?.rule).toBe('email_unconfirmed');
  });
  it('a later step without a draft, or ahead of the draft → 422 onboarding_incomplete', async () => {
    const u = await createUser(h.prisma);
    expect(errorOf(await put(authAs(u.id), 2, { categoryId: 'electrical' }).expect(422)).details?.rule).toBe(
      'onboarding_incomplete',
    );
    const d = await createDraft(h.prisma, { step: 2 });
    expect(
      errorOf(
        await put(d.auth, 3, { services: [{ name: 'Fan install', price: 3000, unit: 'per_visit' }] }).expect(
          422,
        ),
      ).details?.rule,
    ).toBe('onboarding_incomplete');
  });
  it('after publish → 409 already_in_state (AC7)', async () => {
    const l = await createListing(h.prisma);
    const e = errorOf(await put(l.auth, 1, STEP1).expect(409));
    expect([e.code, e.details?.rule]).toEqual(['CONFLICT', 'already_in_state']);
  });
  it('unknown step → 404; bad bodies → 400 with SPEC copy (D-7)', async () => {
    const d = await createDraft(h.prisma, { step: 4 });
    await put(d.auth, 5, {}).expect(404);
    await put(d.auth, 'x', {}).expect(404);
    expect(
      errorOf(await put(d.auth, 1, { ...STEP1, businessName: '' }).expect(400)).fieldErrors?.businessName,
    ).toEqual(['Enter your business name.']);
    expect(errorOf(await put(d.auth, 3, { services: [] }).expect(400)).fieldErrors?.services).toEqual([
      'Add at least one service.',
    ]);
    const tooMany = Array.from({ length: 10 }, (_, i) => `town-${String(i)}`);
    expect(
      errorOf(await put(d.auth, 4, { baseTownId: 'colombo', otherTownIds: tooMany }).expect(400)).fieldErrors
        ?.otherTownIds,
    ).toEqual(['You can add up to 9 other towns.']);
  });
  it('a hidden category → 400 Choose a category.', async () => {
    const d = await createDraft(h.prisma, { step: 2 });
    await h.prisma.category.update({ where: { id: 'handyman' }, data: { active: false } });
    expect(
      errorOf(await put(d.auth, 2, { categoryId: 'handyman' }).expect(400)).fieldErrors?.categoryId,
    ).toEqual(['Choose a category.']);
    await h.prisma.category.update({ where: { id: 'handyman' }, data: { active: true } });
  });
  it('admin → 403', async () => {
    const a = await createUser(h.prisma, { isAdmin: true });
    await put(authAs(a.id, ['admin']), 1, STEP1).expect(403);
  });
});

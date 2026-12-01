import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DocumentMeta, VerificationState } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser, errorOf } from './auth-helpers';
import { resetDb } from './db';
import { minimalPdf, oversized, plainText, solidPng } from './files';
import { authAs, createDraft, createListing, seedProviderCatalog, type Persona } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const api = () => request(h.server);
const upload = (p: Persona, type: string, buffer: Buffer, filename: string, contentType: string) =>
  api()
    .post('/api/me/provider/verification/documents')
    .set(p.auth)
    .field('type', type)
    .attach('file', buffer, { filename, contentType });
const state = async (p: Persona) =>
  VerificationState.parse((await api().get('/api/me/provider/verification').set(p.auth).expect(200)).body);
const keyOf = async (docId: string) =>
  (await h.prisma.verificationDocument.findUniqueOrThrow({ where: { id: docId } })).storageKey;

describe('verification documents (S26, AC1, AC3)', () => {
  it('stages by content type, replaces per slot, submits to pending review', async () => {
    const l = await createListing(h.prisma);
    const front = DocumentMeta.parse(
      (await upload(l, 'nic_front', solidPng(400, 400), 'nic-front.pdf', 'application/pdf').expect(200)).body,
    );
    expect(front).toMatchObject({
      type: 'nic_front',
      mimeType: 'image/png',
      fileName: 'nic-front.pdf',
      url: `/api/files/documents/${front.id}`,
    });
    const oldKey = await keyOf(front.id);
    const front2 = DocumentMeta.parse(
      (await upload(l, 'nic_front', solidPng(450, 450), 'front-2.png', 'image/png').expect(200)).body,
    );
    expect(existsSync(join(h.storageDir, oldKey))).toBe(false);
    const back = DocumentMeta.parse(
      (await upload(l, 'nic_back', minimalPdf(), 'back.pdf', 'application/pdf').expect(200)).body,
    );
    expect(back.mimeType).toBe('application/pdf');
    expect((await state(l)).documents.map((d) => d.id)).toEqual([front2.id, back.id]);

    await api().delete(`/api/me/provider/verification/documents/${back.id}`).set(l.auth).expect(204);
    expect(
      errorOf(await api().post('/api/me/provider/verification/submit').set(l.auth).expect(422)).details?.rule,
    ).toBe('documents_missing');
    await upload(l, 'nic_back', minimalPdf(), 'back.pdf', 'application/pdf').expect(200);

    const s = VerificationState.parse(
      (await api().post('/api/me/provider/verification/submit').set(l.auth).expect(200)).body,
    );
    expect(s).toMatchObject({ status: 'pending_review', editable: false });
    expect(s.documents.map((d) => d.type)).toEqual(['nic_front', 'nic_back']);
    const sub = await h.prisma.verificationSubmission.findFirstOrThrow({
      where: { providerId: l.providerId },
    });
    expect([sub.attempt, sub.trigger, sub.status]).toEqual([1, 'provider', 'pending_review']);

    expect(
      errorOf(await upload(l, 'trade_certificate', solidPng(400, 400), 't.png', 'image/png').expect(422))
        .details?.rule,
    ).toBe('verification_not_editable');
    await api().delete(`/api/me/provider/verification/documents/${front2.id}`).set(l.auth).expect(404); // no longer staged
  });
  it('refuses by content and size (AC3)', async () => {
    const l = await createListing(h.prisma);
    const e = errorOf(await upload(l, 'nic_front', plainText(), 'nic.jpg', 'image/jpeg').expect(415));
    expect(e.message).toBe('Use a JPG, PNG or PDF file.');
    expect(errorOf(await upload(l, 'nic_front', oversized(), 'big.png', 'image/png').expect(413)).code).toBe(
      'PAYLOAD_TOO_LARGE',
    );
    await upload(l, 'passport', solidPng(400, 400), 'p.png', 'image/png').expect(400);
  });
  it('documents are private: owner and admins only, never cached (AC1)', async () => {
    const owner = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const doc = DocumentMeta.parse(
      (await upload(owner, 'nic_front', solidPng(400, 400), 'nic.png', 'image/png').expect(200)).body,
    );
    const mine = await api().get(doc.url).set(owner.auth).expect(200);
    expect(mine.headers['cache-control']).toBe('no-store');
    expect(mine.headers['content-type']).toBe('image/png');
    const admin = await createUser(h.prisma, { isAdmin: true });
    await api()
      .get(doc.url)
      .set(authAs(admin.id, ['admin']))
      .expect(200);
    await api().get(doc.url).set(other.auth).expect(404);
    const customer = await createUser(h.prisma);
    await api().get(doc.url).set(authAs(customer.id)).expect(403); // decision 010 §9
    await api().get(doc.url).expect(401);
    await api()
      .get('/api/files/documents/unknown')
      .set(authAs(admin.id, ['admin']))
      .expect(404);
    await api().delete(`/api/me/provider/verification/documents/${doc.id}`).set(other.auth).expect(404);
  });
  it('rejected: shows the reason, stays editable, resubmits as attempt 2', async () => {
    const l = await createListing(h.prisma);
    await h.prisma.verificationSubmission.create({
      data: {
        providerId: l.providerId,
        attempt: 1,
        status: 'rejected',
        submittedAt: TEST_NOW,
        decidedAt: TEST_NOW,
        rejectionReason: 'The NIC back is blurry.',
      },
    });
    await h.prisma.providerProfile.update({
      where: { id: l.providerId },
      data: { verificationStatus: 'rejected' },
    });
    expect(await state(l)).toMatchObject({
      status: 'rejected',
      editable: true,
      rejectionReason: 'The NIC back is blurry.',
    });
    await upload(l, 'nic_front', solidPng(400, 400), 'f.png', 'image/png').expect(200);
    await upload(l, 'nic_back', solidPng(400, 400), 'b.png', 'image/png').expect(200);
    await api().post('/api/me/provider/verification/submit').set(l.auth).expect(200);
    const subs = await h.prisma.verificationSubmission.findMany({
      where: { providerId: l.providerId },
      orderBy: { attempt: 'asc' },
    });
    expect(subs.map((s) => [s.attempt, s.status])).toEqual([
      [1, 'rejected'],
      [2, 'pending_review'],
    ]);
  });
  it('a draft owner has no verification routes (403)', async () => {
    const d = await createDraft(h.prisma, { step: 5 });
    await api().get('/api/me/provider/verification').set(d.auth).expect(403);
  });
});

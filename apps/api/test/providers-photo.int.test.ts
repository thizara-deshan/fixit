import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { OwnProvider, PhotoResult } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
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

const upload = (auth: { Authorization: string }, buffer: Buffer, filename: string, contentType: string) =>
  request(h.server).put('/api/me/provider/photo').set(auth).attach('file', buffer, { filename, contentType });
const blobPath = (p: Persona, photoUrl: string) =>
  join(h.storageDir, 'photos', p.providerId, photoUrl.split('/').pop() ?? '');

describe('PUT/DELETE /me/provider/photo, GET /files/photos/:key (A26)', () => {
  it('stores by content type, serves with a long cache, replaces and removes the old blob', async () => {
    const l = await createListing(h.prisma);
    const bytes = solidPng(400, 400);
    const first = PhotoResult.parse((await upload(l.auth, bytes, 'me.jpg', 'image/jpeg').expect(200)).body);
    expect(first.photoUrl).toMatch(/^\/api\/files\/photos\/[0-9a-f-]{36}\.png$/); // PNG by content
    const served = await request(h.server).get(first.photoUrl).buffer(true).expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(Buffer.compare(served.body as Buffer, bytes)).toBe(0);

    const second = PhotoResult.parse(
      (await upload(l.auth, solidPng(500, 500), 'new.png', 'image/png').expect(200)).body,
    );
    await request(h.server).get(first.photoUrl).expect(404);
    expect(existsSync(blobPath(l, first.photoUrl))).toBe(false);

    await request(h.server).delete('/api/me/provider/photo').set(l.auth).expect(204);
    expect(
      OwnProvider.parse((await request(h.server).get('/api/me/provider').set(l.auth).expect(200)).body)
        .photoUrl,
    ).toBeNull();
    await request(h.server).get(second.photoUrl).expect(404);
    expect(existsSync(blobPath(l, second.photoUrl))).toBe(false);
  });
  it('refuses by content, size and dimensions (AC3)', async () => {
    const l = await createListing(h.prisma);
    const text = errorOf(await upload(l.auth, plainText(), 'me.jpg', 'image/jpeg').expect(415));
    expect([text.code, text.message]).toEqual(['UNSUPPORTED_MEDIA', 'Use a JPG, PNG or WebP image.']);
    await upload(l.auth, minimalPdf(), 'me.png', 'image/png').expect(415);
    expect(errorOf(await upload(l.auth, oversized(), 'big.png', 'image/png').expect(413)).code).toBe(
      'PAYLOAD_TOO_LARGE',
    );
    expect(
      errorOf(await upload(l.auth, solidPng(300, 300), 'small.png', 'image/png').expect(400)).fieldErrors
        ?.file,
    ).toEqual(['Image must be at least 400 × 400 pixels.']);
    expect(
      errorOf(await request(h.server).put('/api/me/provider/photo').set(l.auth).expect(400)).fieldErrors
        ?.file,
    ).toEqual(['Choose a file.']);
    expect(
      (await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: l.providerId } })).photoKey,
    ).toBeNull();
  });
  it('a draft owner can upload (S19 step 5); no draft → 404; unknown keys → 404', async () => {
    const d = await createDraft(h.prisma, { step: 5 });
    const r = PhotoResult.parse(
      (await upload(d.auth, solidPng(400, 400), 'me.png', 'image/png').expect(200)).body,
    );
    await request(h.server).get(r.photoUrl).expect(200);
    const u = await createUser(h.prisma);
    await upload(authAs(u.id), solidPng(400, 400), 'me.png', 'image/png').expect(404);
    await request(h.server).get('/api/files/photos/00000000-0000-4000-8000-00000000dead.png').expect(404);
    await request(h.server).get('/api/files/photos/not-a-key.png').expect(404);
  });
});

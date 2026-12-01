import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDocumentFiles } from '../prisma/seed-files';
import { seedWorld } from '../prisma/seed-world';
import { StorageService } from '../src/infra/storage/storage.service';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { authAs } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

describe('seedDocumentFiles (D-14)', () => {
  it("writes one blob per seeded key, so Marcus can open p01's documents", async () => {
    const keys = await h.prisma.verificationDocument.findMany({
      select: { storageKey: true },
      distinct: ['storageKey'],
    });
    expect(await seedDocumentFiles(h.prisma, h.app.get(StorageService))).toBe(keys.length);
    const p01 = await h.prisma.providerProfile.findUniqueOrThrow({
      where: { id: 'p01' },
      select: { userId: true },
    });
    const res = await request(h.server)
      .get('/api/files/documents/d-p01-nic_front')
      .set(authAs(p01.userId, ['customer', 'provider']))
      .expect(200);
    expect(res.headers['content-type']).toBe('image/png');
  });
});

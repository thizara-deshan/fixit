import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService, type StoredFile } from '../../infra/storage/storage.service';
import {
  BlobsService,
  newDocumentStorageKey,
  newPhotoKey,
  PHOTO_KEY,
  photoStorageKey,
} from './blobs.service';

class MemoryStorage extends StorageService {
  readonly files = new Map<string, Buffer>();
  failDeletes = false;
  put(key: string, body: Buffer): Promise<void> {
    this.files.set(key, body);
    return Promise.resolve();
  }
  get(key: string): Promise<StoredFile | null> {
    const b = this.files.get(key);
    return Promise.resolve(b ? { body: Readable.from(b), contentType: 'image/png', size: b.length } : null);
  }
  delete(key: string): Promise<void> {
    if (this.failDeletes) return Promise.reject(new Error('disk gone'));
    this.files.delete(key);
    return Promise.resolve();
  }
}
const prismaWithRefs = (refs: Record<string, number>) =>
  ({
    verificationDocument: {
      count: ({ where }: { where: { storageKey: string } }) => Promise.resolve(refs[where.storageKey] ?? 0),
    },
  }) as unknown as PrismaService; // only verificationDocument.count is used by BlobsService

describe('BlobsService (D-6)', () => {
  it('keeps the blob when the write succeeds, removes it when the write throws', async () => {
    const s = new MemoryStorage();
    const b = new BlobsService(s, prismaWithRefs({}));
    await b.withNewBlob('photos/p1/a.png', Buffer.from('a'), 'image/png', () => Promise.resolve(1));
    expect(s.files.has('photos/p1/a.png')).toBe(true);
    await expect(
      b.withNewBlob('photos/p1/b.png', Buffer.from('b'), 'image/png', () =>
        Promise.reject(new Error('tx failed')),
      ),
    ).rejects.toThrow('tx failed');
    expect(s.files.has('photos/p1/b.png')).toBe(false);
  });
  it('discard never throws', async () => {
    const s = new MemoryStorage();
    s.failDeletes = true;
    await expect(new BlobsService(s, prismaWithRefs({})).discard(['x'])).resolves.toBeUndefined();
  });
  it('deletes only document blobs with no remaining rows', async () => {
    const s = new MemoryStorage();
    await s.put('documents/p1/shared.png', Buffer.from('1'));
    await s.put('documents/p1/orphan.png', Buffer.from('2'));
    await new BlobsService(s, prismaWithRefs({ 'documents/p1/shared.png': 1 })).discardUnreferencedDocuments([
      'documents/p1/shared.png',
      'documents/p1/orphan.png',
    ]);
    expect([...s.files.keys()]).toEqual(['documents/p1/shared.png']);
  });
  it('key helpers', () => {
    const k = newPhotoKey('png');
    expect(PHOTO_KEY.test(k)).toBe(true);
    expect(PHOTO_KEY.test('../x.png')).toBe(false);
    expect(PHOTO_KEY.test(`${k.slice(0, -3)}gif`)).toBe(false);
    expect(photoStorageKey('p1', k)).toBe(`photos/p1/${k}`);
    expect(newDocumentStorageKey('p1', 'pdf')).toMatch(/^documents\/p1\/[0-9a-f-]{36}\.pdf$/);
  });
});

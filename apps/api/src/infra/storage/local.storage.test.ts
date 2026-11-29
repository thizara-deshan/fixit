import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalStorageService } from './local.storage';

let dir: string;
let storage: LocalStorageService;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fixit-storage-test-'));
  storage = new LocalStorageService(dir);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function readAll(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of body) chunks.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}

describe('LocalStorageService', () => {
  it('round-trips bytes and content type', async () => {
    await storage.put('photos/p01/a.png', Buffer.from('png-bytes'), 'image/png');
    const f = await storage.get('photos/p01/a.png');
    expect(f?.contentType).toBe('image/png');
    expect(f?.size).toBe(9);
    if (f) expect((await readAll(f.body)).toString()).toBe('png-bytes');
  });
  it('returns null for a missing key and deletes idempotently', async () => {
    expect(await storage.get('photos/p01/missing.png')).toBeNull();
    await storage.put('documents/p01/d.jpg', Buffer.from('x'), 'image/jpeg');
    await storage.delete('documents/p01/d.jpg');
    await storage.delete('documents/p01/d.jpg');
    expect(await storage.get('documents/p01/d.jpg')).toBeNull();
  });
  it.each(['../etc/passwd', '/abs/path', 'a//b', 'a/./b', 'photos/x.meta.json', ''])(
    'rejects key %j',
    async (key) => {
      await expect(storage.get(key)).rejects.toThrow('Invalid storage key');
    },
  );
});

import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { StorageService, type StoredFile } from './storage.service';

const KEY = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const Meta = z.object({ contentType: z.string().min(1) });
const isNotFound = (e: unknown): boolean => e instanceof Error && 'code' in e && e.code === 'ENOENT';

/** Files under STORAGE_LOCAL_DIR; the content type lives in a `<key>.meta.json` sidecar (D-14). */
export class LocalStorageService extends StorageService {
  constructor(private readonly root: string) {
    super();
  }

  private pathFor(key: string): string {
    const parts = key.split('/');
    if (
      !KEY.test(key) ||
      key.endsWith('.meta.json') ||
      parts.some((p) => p === '' || p === '.' || p === '..')
    )
      throw new Error(`Invalid storage key: ${key}`);
    return join(this.root, ...parts);
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const p = this.pathFor(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
    await writeFile(`${p}.meta.json`, JSON.stringify({ contentType }));
  }

  async get(key: string): Promise<StoredFile | null> {
    const p = this.pathFor(key);
    try {
      const [info, meta] = await Promise.all([stat(p), readFile(`${p}.meta.json`, 'utf8')]);
      return {
        body: createReadStream(p),
        contentType: Meta.parse(JSON.parse(meta)).contentType,
        size: info.size,
      };
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    const p = this.pathFor(key);
    await rm(p, { force: true });
    await rm(`${p}.meta.json`, { force: true });
  }
}

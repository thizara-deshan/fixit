import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService } from '../../infra/storage/storage.service';

/** `ProviderProfile.photoKey` = `{uuid}.{ext}`: one URL segment (D-6). */
export const PHOTO_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
export const newPhotoKey = (ext: string): string => `${randomUUID()}.${ext}`;
export const photoStorageKey = (providerId: string, photoKey: string): string =>
  `photos/${providerId}/${photoKey}`;
export const newDocumentStorageKey = (providerId: string, ext: string): string =>
  `documents/${providerId}/${randomUUID()}.${ext}`;

@Injectable()
export class BlobsService {
  private readonly logger = new Logger('Blobs');

  constructor(
    private readonly storage: StorageService,
    private readonly prisma: PrismaService,
  ) {}

  /** Writes the blob, then runs the DB write. If the write throws, the blob is removed and the error rethrown. */
  async withNewBlob<T>(key: string, body: Buffer, contentType: string, write: () => Promise<T>): Promise<T> {
    await this.storage.put(key, body, contentType);
    try {
      return await write();
    } catch (e) {
      await this.discard([key]);
      throw e;
    }
  }

  /** After commit. Never throws: a leftover blob is harmless, failing a committed request is not. */
  async discard(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      try {
        await this.storage.delete(key);
      } catch (e) {
        this.logger.warn(`blob delete failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  /** After commit: deletes document blobs that no VerificationDocument row references any more (copies share keys). */
  async discardUnreferencedDocuments(keys: readonly string[]): Promise<void> {
    for (const key of new Set(keys)) {
      const refs = await this.prisma.verificationDocument.count({ where: { storageKey: key } });
      if (refs === 0) await this.discard([key]);
    }
  }
}

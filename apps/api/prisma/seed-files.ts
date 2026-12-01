import type { PrismaClient } from '@prisma/client';
import { solidPng } from '../src/infra/storage/png';
import type { StorageService } from '../src/infra/storage/storage.service';

/** D-14 (dev only): every seeded document key gets a placeholder image, so S26/S32 previews and /api/files work. */
export async function seedDocumentFiles(prisma: PrismaClient, storage: StorageService): Promise<number> {
  const docs = await prisma.verificationDocument.findMany({
    select: { storageKey: true },
    distinct: ['storageKey'],
  });
  const png = solidPng(600, 400);
  for (const d of docs) await storage.put(d.storageKey, png, 'image/png');
  return docs.length;
}

import { Injectable } from '@nestjs/common';
import type { PhotoResult } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import type { CheckedUpload } from '../../common/pipes/upload.pipe';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BlobsService, newPhotoKey, photoStorageKey } from './blobs.service';
import { photoUrlOf } from './mappers';
import { requireProviderId } from './own-provider.service';
import { lockProvider } from './provider.repo';

@Injectable()
export class PhotoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly blobs: BlobsService,
  ) {}

  /** A26 upload/replace (draft or listing). The old blob goes after commit (D-6). */
  async put(user: AuthUser, file: CheckedUpload): Promise<PhotoResult> {
    const id = requireProviderId(user);
    const photoKey = newPhotoKey(file.ext);
    const old = await this.blobs.withNewBlob(photoStorageKey(id, photoKey), file.buffer, file.mimeType, () =>
      this.prisma.$transaction(async (tx) => {
        await lockProvider(tx, id);
        const p = await tx.providerProfile.findUniqueOrThrow({ where: { id }, select: { photoKey: true } });
        await tx.providerProfile.update({ where: { id }, data: { photoKey } });
        return p.photoKey;
      }),
    );
    if (old !== null) await this.blobs.discard([photoStorageKey(id, old)]);
    return { photoUrl: photoUrlOf(photoKey) };
  }

  /** A26 remove. Idempotent: no photo → 204 as well. */
  async remove(user: AuthUser): Promise<void> {
    const id = requireProviderId(user);
    const old = await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, id);
      const p = await tx.providerProfile.findUniqueOrThrow({ where: { id }, select: { photoKey: true } });
      await tx.providerProfile.update({ where: { id }, data: { photoKey: null } });
      return p.photoKey;
    });
    if (old !== null) await this.blobs.discard([photoStorageKey(id, old)]);
  }
}

import { Injectable } from '@nestjs/common';
import type { AreasBody, OwnProvider } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { OwnProviderService, requireProviderId } from './own-provider.service';
import { lockProvider, replaceAreas } from './provider.repo';

/** S24 business details (A23) and S25 service areas (A25) of a published listing. */
@Injectable()
export class ListingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly own: OwnProviderService,
  ) {}

  /** A25. Search matching (BR-04) changes with the commit. */
  async updateAreas(user: AuthUser, body: AreasBody): Promise<OwnProvider> {
    const id = requireProviderId(user);
    await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, id);
      await replaceAreas(tx, id, body);
    });
    return this.own.load(id);
  }
}

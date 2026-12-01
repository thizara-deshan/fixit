import { Injectable } from '@nestjs/common';
import {
  reverificationFor,
  type AreasBody,
  type OwnProvider,
  type ReverificationReason,
  type UpdateBusinessBody,
  type UpdateBusinessResult,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { OwnProviderService, requireProviderId } from './own-provider.service';
import { assertActiveCategory, lockProvider, refreshDerived, replaceAreas } from './provider.repo';
import { requeueForReverification } from './verification.repo';

/** S24 business details (A23) and S25 service areas (A25) of a published listing. */
@Injectable()
export class ListingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly own: OwnProviderService,
    private readonly notifications: NotificationsService,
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

  /** A23. BR-21 only from verified (decision 006); everything in one transaction; email after commit (D-13). */
  async updateBusiness(user: AuthUser, body: UpdateBusinessBody): Promise<UpdateBusinessResult> {
    const id = requireProviderId(user);
    const now = this.clock.now();
    const reason = await this.prisma.$transaction(async (tx): Promise<ReverificationReason | null> => {
      await lockProvider(tx, id);
      await assertActiveCategory(tx, body.categoryId);
      const p = await tx.providerProfile.findUniqueOrThrow({
        where: { id },
        select: { businessName: true, categoryId: true, verificationStatus: true },
      });
      const r = reverificationFor({
        status: p.verificationStatus,
        before: { businessName: p.businessName, categoryId: p.categoryId },
        after: body,
      });
      await tx.providerProfile.update({
        where: { id },
        data: {
          businessName: body.businessName,
          bio: body.bio,
          yearsExperience: body.yearsExperience,
          categoryId: body.categoryId,
        },
      });
      if (r !== null) await requeueForReverification(tx, id, r, now);
      await refreshDerived(tx, id);
      return r;
    });
    if (reason !== null) {
      const owner = await this.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { email: true, fullName: true },
      });
      await this.notifications.badgeRemoved(owner, reason);
    }
    return { provider: await this.own.load(id), reverification: reason };
  }
}

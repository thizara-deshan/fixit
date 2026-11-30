import { Injectable } from '@nestjs/common';
import { OPEN_STATUSES, type Me } from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ME_SELECT, toMe } from './mappers';

@Injectable()
export class MeService {
  constructor(private readonly prisma: PrismaService) {}

  /** Roles derived fresh (D5, D11); counts from queries. */
  async load(userId: string): Promise<Me> {
    const row = await this.prisma.user.findUnique({ where: { id: userId }, select: ME_SELECT });
    if (!row) throw AppError.notFound('User');
    const provider = row.provider;
    const [openRequestCount, pendingRequestCount, rejection] = await Promise.all([
      this.prisma.serviceRequest.count({ where: { customerId: userId, status: { in: [...OPEN_STATUSES] } } }),
      provider === null
        ? Promise.resolve(0)
        : this.prisma.serviceRequest.count({ where: { providerId: provider.id, status: 'pending' } }),
      provider?.verificationStatus === 'rejected'
        ? this.prisma.verificationSubmission.findFirst({
            where: { providerId: provider.id, status: 'rejected' },
            orderBy: { attempt: 'desc' },
            select: { rejectionReason: true },
          })
        : Promise.resolve(null),
    ]);
    return toMe(row, {
      openRequestCount,
      pendingRequestCount,
      rejectionReason: rejection?.rejectionReason ?? null,
    });
  }
}

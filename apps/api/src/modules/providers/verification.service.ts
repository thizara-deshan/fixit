import { Injectable } from '@nestjs/common';
import { isVerificationEditable, type VerificationState } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DOC_SELECT, toVerificationState } from './mappers';
import { requireProviderId } from './own-provider.service';

/** S26 (F-16, BR-17, BR-18) and the private document stream (BR-17, D-9). */
@Injectable()
export class VerificationService {
  constructor(private readonly prisma: PrismaService) {}

  get(user: AuthUser): Promise<VerificationState> {
    return this.state(requireProviderId(user));
  }

  async state(providerId: string): Promise<VerificationState> {
    const p = await this.prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: {
        verificationStatus: true,
        verifiedAt: true,
        submissions: {
          orderBy: { attempt: 'desc' },
          select: { status: true, rejectionReason: true, documents: { select: DOC_SELECT } },
        },
      },
    });
    if (p === null) throw AppError.notFound('Provider');
    const docs = isVerificationEditable(p.verificationStatus)
      ? await this.prisma.verificationDocument.findMany({
          where: { providerId, submissionId: null },
          select: DOC_SELECT,
        })
      : (p.submissions[0]?.documents ?? []);
    const rejected = p.submissions.find((s) => s.status === 'rejected');
    return toVerificationState(
      {
        verificationStatus: p.verificationStatus,
        verifiedAt: p.verifiedAt,
        rejectionReason: rejected?.rejectionReason ?? null,
      },
      docs,
    );
  }
}

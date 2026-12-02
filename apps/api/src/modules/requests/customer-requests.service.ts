import { Injectable } from '@nestjs/common';
import { evaluateEligibility, type Eligibility } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { gatherEligibility } from './requests.policies';

/** ARCH §3.4 customer routes. "My" ids always come from the token (D3). */
@Injectable()
export class CustomerRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  /** F-14 / S3.E7: the same evaluation order as the mock. */
  async eligibility(user: AuthUser, providerId: string): Promise<Eligibility> {
    const viewer = {
      userId: user.id,
      isAdmin: user.roles.includes('admin'),
      emailConfirmed: user.emailConfirmed,
    };
    return evaluateEligibility(await gatherEligibility(this.prisma, viewer, providerId));
  }
}

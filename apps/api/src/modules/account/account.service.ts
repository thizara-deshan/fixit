import { Injectable } from '@nestjs/common';
import type { Me, UpdateMeBody } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { MeService } from './me.service';

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly me: MeService,
  ) {}

  /** A9. `mobile: null` clears it, except for published providers (BR-23). Ids come from the token only. */
  async update(user: AuthUser, body: UpdateMeBody): Promise<Me> {
    if (body.mobile === null && user.roles.includes('provider')) throw AppError.rule('mobile_missing');
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        ...(body.fullName === undefined ? {} : { fullName: body.fullName }),
        ...(body.mobile === undefined ? {} : { mobile: body.mobile }),
      },
    });
    return this.me.load(user.id);
  }
}

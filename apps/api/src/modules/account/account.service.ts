import { Injectable } from '@nestjs/common';
import type { Me, UpdateMeBody, ChangePasswordBody } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { hashPassword, verifyPassword } from '../../infra/crypto/password';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { TokensService } from '../auth/tokens.service';
import { MeService } from './me.service';

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly me: MeService,
    private readonly tokens: TokensService,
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

  /** A9. Google-only accounts have no current password → current_password_wrong. Other sessions end (D-2). */
  async changePassword(user: AuthUser, body: ChangePasswordBody): Promise<void> {
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    if (!row) throw AppError.notFound('User');
    if (row.passwordHash === null || !(await verifyPassword(row.passwordHash, body.currentPassword)))
      throw AppError.rule('current_password_wrong');
    if (body.newPassword === body.currentPassword) throw AppError.rule('password_reused');
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(body.newPassword) },
    });
    await this.tokens.revokeAllForUser(user.id, user.sessionId);
  }
}

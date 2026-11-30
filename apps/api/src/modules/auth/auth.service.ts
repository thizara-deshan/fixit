import { Inject, Injectable } from '@nestjs/common';
import type {
  AuthSession,
  LoginBody,
  Me,
  RegisterBody,
  ConfirmEmailBody,
  ConfirmEmailResult,
  ForgotPasswordBody,
  ResetPasswordBody,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { Clock } from '../../infra/clock/clock';
import { hashPassword, verifyPassword } from '../../infra/crypto/password';
import { randomToken } from '../../infra/crypto/tokens';
import { prismaErrorCode } from '../../infra/prisma/errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { MeService } from '../account/me.service';
import { NotificationsService } from '../notifications/notifications.service';
import { issueEmailToken, findEmailToken, isUsable } from './email-tokens.repo';
import { TokensService } from './tokens.service';

export interface IssuedSession {
  session: AuthSession;
  refreshToken: string; // raw fx_rt value
}
interface PasswordUser {
  id: string;
  isAdmin: boolean;
  status: 'active' | 'suspended';
}

@Injectable()
export class AuthService {
  private dummyHash: Promise<string> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    private readonly me: MeService,
    private readonly clock: Clock,
    private readonly notifications: NotificationsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** A3. Suspension is checked only after a correct password (ARCH §6.1). */
  async login(body: LoginBody, userAgent: string | null): Promise<IssuedSession> {
    const user = await this.checkPassword(body);
    if (user.status === 'suspended') throw AppError.suspended();
    return this.startSession(user.id, userAgent);
  }

  /** Unknown email, Google-only account and wrong password all cost one argon2 verify (constant time). */
  private async checkPassword(body: LoginBody): Promise<PasswordUser> {
    const user = await this.prisma.user.findUnique({
      where: { email: body.email },
      select: { id: true, isAdmin: true, status: true, passwordHash: true },
    });
    if (user === null || user.passwordHash === null) {
      await verifyPassword(await this.dummy(), body.password);
      throw AppError.invalidCredentials();
    }
    if (!(await verifyPassword(user.passwordHash, body.password))) throw AppError.invalidCredentials();
    return { id: user.id, isAdmin: user.isAdmin, status: user.status };
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= hashPassword(randomToken());
    return this.dummyHash;
  }

  private async startSession(userId: string, userAgent: string | null): Promise<IssuedSession> {
    const { familyId, refreshToken } = await this.tokens.startFamily(userId, userAgent);
    return { session: await this.sessionFor(userId, familyId), refreshToken };
  }

  private async sessionFor(userId: string, familyId: string): Promise<AuthSession> {
    const user = await this.me.load(userId);
    return {
      accessToken: this.tokens.accessToken(userId, user.roles, familyId),
      expiresIn: this.env.ACCESS_TOKEN_TTL_SEC,
      user,
    };
  }

  /** S29.E4: a non-admin, wrong password or suspended account gets the same invalid_credentials. */
  async adminLogin(body: LoginBody, userAgent: string | null): Promise<IssuedSession> {
    const user = await this.checkPassword(body);
    if (!user.isAdmin || user.status === 'suspended') throw AppError.invalidCredentials();
    return this.startSession(user.id, userAgent);
  }

  currentUser(userId: string): Promise<Me> {
    return this.me.load(userId);
  }

  /** A1. Email is lowercased by the contract; the unique index backs up the pre-check. */
  async register(body: RegisterBody): Promise<void> {
    const taken = await this.prisma.user.findUnique({ where: { email: body.email }, select: { id: true } });
    if (taken) throw AppError.conflict('email_taken');
    const passwordHash = await hashPassword(body.password);
    const now = this.clock.now();
    let raw: string;
    try {
      raw = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { email: body.email, fullName: body.fullName, passwordHash },
          select: { id: true },
        });
        return issueEmailToken(tx, user.id, 'confirm_email', now);
      });
    } catch (e) {
      if (prismaErrorCode(e) === 'P2002') throw AppError.conflict('email_taken');
      throw e;
    }
    await this.notifications.confirmEmail({ email: body.email, fullName: body.fullName }, raw); // after commit, never throws
  }

  /** A6. Reopening the link after confirming → already_confirmed (D-6). */
  async confirmEmail(body: ConfirmEmailBody): Promise<ConfirmEmailResult> {
    const now = this.clock.now();
    const token = await findEmailToken(this.prisma, body.token, 'confirm_email');
    if (!token) throw AppError.rule('token_invalid');
    if (token.user.emailConfirmedAt !== null) return { status: 'already_confirmed' };
    if (!isUsable(token, now)) throw AppError.rule('token_invalid');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: token.userId }, data: { emailConfirmedAt: now } }),
      this.prisma.authToken.update({ where: { id: token.id }, data: { usedAt: now } }),
    ]);
    return { status: 'confirmed' };
  }

  /** A5. Already confirmed → 204 without an email. The 1/60 s limit is RateLimitGuard's (decision 008). */
  async resendConfirmation(user: AuthUser): Promise<void> {
    if (user.emailConfirmed) return;
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { email: true, fullName: true },
    });
    if (!row) throw AppError.notFound('User');
    const raw = await issueEmailToken(this.prisma, user.id, 'confirm_email', this.clock.now());
    await this.notifications.confirmEmail(row, raw);
  }

  /** ARCH §6.2. Any refusal is 401; the controller clears the cookie. */
  async refresh(raw: string | null, userAgent: string | null): Promise<IssuedSession> {
    if (raw === null) throw AppError.unauthenticated();
    const rotated = await this.tokens.rotate(raw, userAgent);
    if (!rotated.ok) throw AppError.unauthenticated();
    const user = await this.prisma.user.findUnique({
      where: { id: rotated.userId },
      select: { status: true },
    });
    if (!user) throw AppError.unauthenticated();
    if (user.status === 'suspended') {
      await this.tokens.revokeFamily(rotated.familyId);
      throw AppError.suspended();
    }
    return {
      session: await this.sessionFor(rotated.userId, rotated.familyId),
      refreshToken: rotated.refreshToken,
    };
  }

  /** A4: revokes the presented token's family (if it maps to one). */
  async logout(raw: string): Promise<void> {
    await this.tokens.revokeByRaw(raw);
  }

  /** A7: always 204. Any existing account (Google-only too) gets a 1-hour link. */
  async forgotPassword(body: ForgotPasswordBody): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email: body.email },
      select: { id: true, email: true, fullName: true },
    });
    if (!user) return;
    const raw = await issueEmailToken(this.prisma, user.id, 'reset_password', this.clock.now());
    await this.notifications.passwordReset(user, raw);
  }

  /** A8. One transaction: new hash, every unused reset link spent, every session revoked. */
  async resetPassword(body: ResetPasswordBody): Promise<void> {
    const now = this.clock.now();
    const token = await findEmailToken(this.prisma, body.token, 'reset_password');
    if (!token || !isUsable(token, now)) throw AppError.rule('token_invalid');
    const passwordHash = await hashPassword(body.password);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: token.userId }, data: { passwordHash } }),
      this.prisma.authToken.updateMany({
        where: { userId: token.userId, type: 'reset_password', usedAt: null },
        data: { usedAt: now },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: token.userId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
  }
}

import { Inject, Injectable } from '@nestjs/common';
import type { AuthSession, LoginBody, Me } from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { hashPassword, verifyPassword } from '../../infra/crypto/password';
import { randomToken } from '../../infra/crypto/tokens';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { MeService } from '../account/me.service';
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
}

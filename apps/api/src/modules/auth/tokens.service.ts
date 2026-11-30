import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Role } from '@fixit/contracts';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { Clock } from '../../infra/clock/clock';
import { randomToken, sha256 } from '../../infra/crypto/tokens';
import { PrismaService } from '../../infra/prisma/prisma.service';

export interface IssuedRefresh {
  familyId: string;
  refreshToken: string; // raw cookie value; only its SHA-256 is stored
}
export type RotateResult =
  ({ ok: true; userId: string } & IssuedRefresh) | { ok: false; reason: 'unknown' | 'reused' | 'expired' };

@Injectable()
export class TokensService {
  private readonly jwt: JwtService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.jwt = new JwtService({ secret: env.JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256' } });
  }

  /** ARCH §6.2 claims + sid (decision 008). iat/exp use the JWT library clock (D-7). */
  accessToken(userId: string, roles: Role[], familyId: string): string {
    return this.jwt.sign({ sub: userId, roles, sid: familyId }, { expiresIn: this.env.ACCESS_TOKEN_TTL_SEC });
  }

  /** Login / Google: a new family. */
  async startFamily(userId: string, userAgent: string | null): Promise<IssuedRefresh> {
    const familyId = randomUUID();
    const refreshToken = randomToken();
    await this.prisma.refreshToken.create({
      data: { userId, familyId, tokenHash: sha256(refreshToken), expiresAt: this.expiry(), userAgent },
    });
    return { familyId, refreshToken };
  }

  /** ARCH §6.2 rotation. A revoked or already-rotated token is a theft signal → whole family revoked. */
  async rotate(raw: string, userAgent: string | null): Promise<RotateResult> {
    const now = this.clock.now();
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(raw) } });
    if (!row) return { ok: false, reason: 'unknown' };
    if (row.revokedAt !== null || row.replacedById !== null) {
      await this.revokeFamily(row.familyId);
      return { ok: false, reason: 'reused' };
    }
    if (row.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' };

    const refreshToken = randomToken();
    const newId = randomUUID();
    const claimed = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.refreshToken.updateMany({
        where: { id: row.id, revokedAt: null, replacedById: null },
        data: { replacedById: newId },
      });
      if (updated.count === 0) return false; // a concurrent refresh used it first
      await tx.refreshToken.create({
        data: {
          id: newId,
          userId: row.userId,
          familyId: row.familyId,
          tokenHash: sha256(refreshToken),
          expiresAt: this.expiry(),
          userAgent,
        },
      });
      return true;
    });
    if (!claimed) {
      await this.revokeFamily(row.familyId);
      return { ok: false, reason: 'reused' };
    }
    return { ok: true, userId: row.userId, familyId: row.familyId, refreshToken };
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
  }

  /** Logout: the family of the presented token, if it exists. */
  async revokeByRaw(raw: string): Promise<void> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(raw) },
      select: { familyId: true },
    });
    if (row) await this.revokeFamily(row.familyId);
  }

  /** Password reset (all) and change (all except the current family). */
  async revokeAllForUser(userId: string, exceptFamilyId: string | null = null): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptFamilyId === null ? {} : { familyId: { not: exceptFamilyId } }),
      },
      data: { revokedAt: this.clock.now() },
    });
  }

  private expiry(): Date {
    return new Date(this.clock.now().getTime() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  }
}

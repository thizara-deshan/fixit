import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AccessTokenClaims, deriveRoles } from '@fixit/contracts';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { IS_PUBLIC_KEY } from '../decorators/public';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/app-request';

/** ARCH §6.3: verifies the Bearer JWT, then loads the user (roles derived fresh, suspension immediate). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly jwt: JwtService;

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    @Inject(ENV) env: Env,
  ) {
    this.jwt = new JwtService({ secret: env.JWT_ACCESS_SECRET, verifyOptions: { algorithms: ['HS256'] } });
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic === true) return true;

    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const header = req.headers.authorization;
    if (header === undefined || !header.startsWith('Bearer ')) throw AppError.unauthenticated();

    let claims: { sub: string; sid?: string | undefined };
    try {
      const payload: unknown = await this.jwt.verifyAsync(header.slice('Bearer '.length));
      claims = AccessTokenClaims.parse(payload);
    } catch {
      throw AppError.unauthenticated();
    }
    const sub = claims.sub;

    const user = await this.prisma.user.findUnique({
      where: { id: sub },
      select: {
        id: true,
        status: true,
        isAdmin: true,
        emailConfirmedAt: true,
        provider: { select: { id: true, onboardingComplete: true } },
      },
    });
    if (!user) throw AppError.unauthenticated();
    if (user.status === 'suspended') throw AppError.suspended();

    req.user = {
      id: user.id,
      roles: deriveRoles({
        isAdmin: user.isAdmin,
        providerPublished: user.provider?.onboardingComplete ?? false,
      }),
      providerId: user.provider?.id ?? null,
      emailConfirmed: user.emailConfirmedAt !== null,
      sessionId: claims.sid ?? null,
    };
    return true;
  }
}

import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/app-request';
import { RATE_LIMIT_KEY } from './rate-limit.decorator';
import { RateLimiter } from './rate-limiter';
import { emailOf, RATE_LIMITS, rateKeys, type RateLimitKey } from './rules';

/** Runs after JwtAuthGuard/RolesGuard so `user` trackers see req.user. Every rule counts; any over → 429. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiter,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const key = this.reflector.get<RateLimitKey | undefined>(RATE_LIMIT_KEY, ctx.getHandler());
    if (key === undefined) return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const subject = { ip: req.ip ?? 'unknown', email: emailOf(req.body), userId: req.user?.id ?? null };
    const allowed = rateKeys(RATE_LIMITS[key], subject).map(({ key: k, rule }) =>
      this.limiter.hit(k, rule.limit, rule.windowMs),
    );
    if (allowed.includes(false)) throw AppError.rateLimited();
    return true;
  }
}

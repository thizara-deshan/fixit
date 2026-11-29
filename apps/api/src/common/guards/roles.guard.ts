import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@fixit/contracts';
import { IS_PUBLIC_KEY } from '../decorators/public';
import { ROLES_KEY, type RoleAccess } from '../decorators/roles';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/app-request';

const NEEDS: Record<RoleAccess, Role> = { user: 'customer', provider: 'provider', admin: 'admin' };

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets) === true) return true;
    const required = this.reflector.getAllAndOverride<RoleAccess[] | undefined>(ROLES_KEY, targets);
    if (required === undefined || required.length === 0)
      throw new Error(
        'Route reached RolesGuard without @Public() or @Roles(); the boot-time route audit should have refused it.',
      );
    const user = ctx.switchToHttp().getRequest<AppRequest>().user;
    if (!user) throw AppError.unauthenticated();
    if (!required.some((a) => user.roles.includes(NEEDS[a]))) throw AppError.forbidden();
    return true;
  }
}

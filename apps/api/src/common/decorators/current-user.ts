import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/app-request';

/** The signed-in user from JwtAuthGuard. Services use its ids for "my" resources, never ids from the client. */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const user = ctx.switchToHttp().getRequest<AppRequest>().user;
  if (!user) throw AppError.unauthenticated();
  return user;
});

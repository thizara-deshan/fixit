import { Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuthSession, LoginBody } from '@fixit/contracts';
import { Public } from '../../common/decorators/public';
import { ZBody } from '../../common/decorators/zod';
import type { AppRequest } from '../../common/http/app-request';
import { respond } from '../../common/http/respond';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { AuthService } from './auth.service';
import { setRefreshCookie, userAgentOf } from './cookies';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @RateLimit('login')
  @Post('login')
  @HttpCode(200)
  async login(
    @ZBody(LoginBody) body: LoginBody,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSession> {
    const issued = await this.auth.login(body, userAgentOf(req));
    setRefreshCookie(res, this.env, issued.refreshToken);
    return respond(AuthSession, issued.session);
  }

  @Public()
  @RateLimit('login')
  @Post('admin/login')
  @HttpCode(200)
  async adminLogin(
    @ZBody(LoginBody) body: LoginBody,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSession> {
    const issued = await this.auth.adminLogin(body, userAgentOf(req));
    setRefreshCookie(res, this.env, issued.refreshToken);
    return respond(AuthSession, issued.session);
  }
}

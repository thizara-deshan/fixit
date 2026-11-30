import { Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  AuthSession,
  LoginBody,
  Me,
  RegisterBody,
  ConfirmEmailBody,
  ConfirmEmailResult,
  ForgotPasswordBody,
  ResetPasswordBody,
} from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Public } from '../../common/decorators/public';
import { Roles } from '../../common/decorators/roles';
import { ZBody } from '../../common/decorators/zod';
import type { AppRequest } from '../../common/http/app-request';
import { respond } from '../../common/http/respond';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { AuthService } from './auth.service';
import { isSameOriginRequest } from './origin';
import { setRefreshCookie, userAgentOf, clearRefreshCookie, readCookie, REFRESH_COOKIE } from './cookies';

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

  @Roles('user', 'admin')
  @Get('me')
  async me(@CurrentUser() user: AuthUser): Promise<Me> {
    return respond(Me, await this.auth.currentUser(user.id));
  }

  @Public()
  @RateLimit('register')
  @Post('register')
  @HttpCode(204)
  async register(@ZBody(RegisterBody) body: RegisterBody): Promise<void> {
    await this.auth.register(body);
  }

  @Public()
  @RateLimit('confirmEmail')
  @Post('confirm-email')
  @HttpCode(200)
  async confirmEmail(@ZBody(ConfirmEmailBody) body: ConfirmEmailBody): Promise<ConfirmEmailResult> {
    return respond(ConfirmEmailResult, await this.auth.confirmEmail(body));
  }

  @Roles('user')
  @RateLimit('resendConfirmation')
  @Post('resend-confirmation')
  @HttpCode(204)
  async resendConfirmation(@CurrentUser() user: AuthUser): Promise<void> {
    await this.auth.resendConfirmation(user);
  }

  @Public()
  @RateLimit('refresh')
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response): Promise<AuthSession> {
    if (!isSameOriginRequest(req.headers, this.env.APP_ORIGIN)) throw AppError.unauthenticated(); // AC8
    try {
      const issued = await this.auth.refresh(readCookie(req, REFRESH_COOKIE), userAgentOf(req));
      setRefreshCookie(res, this.env, issued.refreshToken);
      return respond(AuthSession, issued.session);
    } catch (e) {
      clearRefreshCookie(res, this.env);
      throw e;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response): Promise<void> {
    if (!isSameOriginRequest(req.headers, this.env.APP_ORIGIN)) throw AppError.unauthenticated();
    const raw = readCookie(req, REFRESH_COOKIE);
    if (raw !== null) await this.auth.logout(raw);
    clearRefreshCookie(res, this.env);
  }

  @Public()
  @RateLimit('forgotPassword')
  @Post('forgot-password')
  @HttpCode(204)
  async forgotPassword(@ZBody(ForgotPasswordBody) body: ForgotPasswordBody): Promise<void> {
    await this.auth.forgotPassword(body);
  }

  @Public()
  @RateLimit('resetPassword')
  @Post('reset-password')
  @HttpCode(204)
  async resetPassword(@ZBody(ResetPasswordBody) body: ResetPasswordBody): Promise<void> {
    await this.auth.resetPassword(body);
  }
}

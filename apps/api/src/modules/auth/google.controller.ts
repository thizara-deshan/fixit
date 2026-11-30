import { Controller, Get, Inject, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { GoogleCallbackQuery, GoogleStartQuery } from '@fixit/contracts';
import { Public } from '../../common/decorators/public';
import { ZQuery } from '../../common/decorators/zod';
import type { AppRequest } from '../../common/http/app-request';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import {
  clearGoogleStateCookie,
  GOOGLE_STATE_COOKIE,
  readCookie,
  setGoogleStateCookie,
  setRefreshCookie,
  userAgentOf,
} from './cookies';
import { GoogleService } from './google.service';

@Controller('auth/google')
export class GoogleController {
  constructor(
    private readonly google: GoogleService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Get()
  start(@ZQuery(GoogleStartQuery) query: GoogleStartQuery, @Res() res: Response): void {
    const { url, stateCookie } = this.google.start(query);
    setGoogleStateCookie(res, this.env, stateCookie);
    res.redirect(302, url);
  }

  @Public()
  @Get('callback')
  async callback(
    @ZQuery(GoogleCallbackQuery) query: GoogleCallbackQuery,
    @Req() req: AppRequest,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.google.callback(query, readCookie(req, GOOGLE_STATE_COOKIE), userAgentOf(req));
    clearGoogleStateCookie(res, this.env);
    if (result.refreshToken !== null) setRefreshCookie(res, this.env, result.refreshToken);
    res.redirect(302, result.redirect);
  }
}

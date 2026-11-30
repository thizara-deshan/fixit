import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { GoogleStartQuery } from '@fixit/contracts';
import { Public } from '../../common/decorators/public';
import { ZQuery } from '../../common/decorators/zod';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { setGoogleStateCookie } from './cookies';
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
}

import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { AccountModule } from '../account/account.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { GoogleController } from './google.controller';
import { GoogleIdentity, googleIdentityFor } from './google-identity';
import { GoogleService } from './google.service';
import { TokensModule } from './tokens.module';

@Module({
  imports: [AccountModule, TokensModule, NotificationsModule],
  controllers: [AuthController, GoogleController],
  providers: [
    AuthService,
    GoogleService,
    {
      provide: GoogleIdentity,
      inject: [ENV],
      useFactory: (env: Env): GoogleIdentity => googleIdentityFor(env),
    },
  ],
})
export class AuthModule {}

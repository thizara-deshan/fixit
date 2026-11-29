import { Global, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { MailService } from './mail.service';
import { MemoryMailService } from './memory.mail';
import { SmtpMailService } from './smtp.mail';

@Global()
@Module({
  providers: [
    {
      provide: MailService,
      inject: [ENV],
      useFactory: (env: Env): MailService =>
        env.NODE_ENV === 'test' ? new MemoryMailService() : new SmtpMailService(env),
    },
  ],
  exports: [MailService],
})
export class MailModule {}

import { Module } from '@nestjs/common';
import { ExpiryScheduler } from './expiry.scheduler';
import { RequestsModule } from './requests.module';

/** In-process cron jobs (D7). AppModule imports this only when ENABLE_JOBS=true. */
@Module({ imports: [RequestsModule], providers: [ExpiryScheduler] })
export class JobsModule {}

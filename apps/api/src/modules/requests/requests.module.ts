import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { CustomerRequestsController } from './customer-requests.controller';
import { CustomerRequestsService } from './customer-requests.service';
import { ExpiryJob } from './expiry.job';
import { ProviderRequestsController } from './provider-requests.controller';
import { ProviderRequestsService } from './provider-requests.service';
import { RequestMailer } from './request-mailer.service';
import { RequestViewsService } from './request-views.service';

/** ARCH §3.4 (D-1). Later tasks add the provider controller and the expiry job. */
@Module({
  imports: [NotificationsModule],
  controllers: [CustomerRequestsController, ProviderRequestsController],
  providers: [
    CustomerRequestsService,
    ProviderRequestsService,
    RequestViewsService,
    RequestMailer,
    ExpiryJob,
  ],
  exports: [ExpiryJob],
})
export class RequestsModule {}

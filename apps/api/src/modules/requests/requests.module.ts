import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { CustomerRequestsController } from './customer-requests.controller';
import { CustomerRequestsService } from './customer-requests.service';
import { RequestMailer } from './request-mailer.service';
import { RequestViewsService } from './request-views.service';

/** ARCH §3.4 (D-1). Later tasks add the provider controller and the expiry job. */
@Module({
  imports: [NotificationsModule],
  controllers: [CustomerRequestsController],
  providers: [CustomerRequestsService, RequestViewsService, RequestMailer],
})
export class RequestsModule {}

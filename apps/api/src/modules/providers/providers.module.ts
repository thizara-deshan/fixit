import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { BlobsService } from './blobs.service';
import { OwnProviderController } from './own-provider.controller';
import { OwnProviderService } from './own-provider.service';

/** ARCH §3.3 own listing + §3.3 file routes (D-1). Later tasks add services and controllers here. */
@Module({
  imports: [NotificationsModule],
  controllers: [OwnProviderController],
  providers: [OwnProviderService, BlobsService],
})
export class ProvidersModule {}

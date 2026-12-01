import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { BlobsService } from './blobs.service';
import { OnboardingService } from './onboarding.service';
import { VerificationController } from './verification.controller';
import { VerificationService } from './verification.service';
import { OwnProviderController } from './own-provider.controller';
import { DashboardService } from './dashboard.service';
import { FilesController } from './files.controller';
import { ListingService } from './listing.service';
import { OwnProviderService } from './own-provider.service';
import { PhotoService } from './photo.service';
import { ServicesService } from './services.service';

/** ARCH §3.3 own listing + §3.3 file routes (D-1). Later tasks add services and controllers here. */
@Module({
  imports: [NotificationsModule],
  controllers: [OwnProviderController, VerificationController, FilesController],
  providers: [
    OwnProviderService,
    OnboardingService,
    ServicesService,
    ListingService,
    PhotoService,
    DashboardService,
    VerificationService,
    BlobsService,
  ],
})
export class ProvidersModule {}

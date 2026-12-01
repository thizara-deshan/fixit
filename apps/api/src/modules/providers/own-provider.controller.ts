import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  AreasBody,
  OwnProvider,
  PhotoResult,
  ProviderDashboard,
  Service,
  ServiceBody,
  UpdateBusinessBody,
  UpdateBusinessResult,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { ZBody } from '../../common/decorators/zod';
import { UPLOAD_MULTER_OPTIONS, UploadPipe, type CheckedUpload } from '../../common/pipes/upload.pipe';
import { Roles } from '../../common/decorators/roles';
import { respond } from '../../common/http/respond';
import { DashboardService } from './dashboard.service';
import { ListingService } from './listing.service';
import { OnboardingService } from './onboarding.service';
import { OwnProviderService } from './own-provider.service';
import { PhotoService } from './photo.service';
import { ServicesService } from './services.service';

/** ARCH §3.3 routes under /me/provider (pause is M24). "My" ids come from the token only. */
@Controller('me/provider')
export class OwnProviderController {
  constructor(
    private readonly own: OwnProviderService,
    private readonly onboarding: OnboardingService,
    private readonly services: ServicesService,
    private readonly listing: ListingService,
    private readonly photos: PhotoService,
    private readonly dashboard: DashboardService,
  ) {}

  @Roles('user')
  @Get()
  async get(@CurrentUser() user: AuthUser): Promise<OwnProvider> {
    return respond(OwnProvider, await this.own.get(user));
  }

  /** A21. `:step` and the body are parsed in the service (the body schema depends on the step). */
  @Roles('user')
  @Put('onboarding/:step')
  async saveStep(
    @CurrentUser() user: AuthUser,
    @Param('step') step: string,
    @Body() body: unknown,
  ): Promise<OwnProvider> {
    return respond(OwnProvider, await this.onboarding.saveStep(user, step, body));
  }

  @Roles('user')
  @Post('publish')
  @HttpCode(200)
  async publish(@CurrentUser() user: AuthUser): Promise<OwnProvider> {
    return respond(OwnProvider, await this.onboarding.publish(user));
  }

  @Roles('provider')
  @Post('services')
  @HttpCode(200)
  async createService(
    @CurrentUser() user: AuthUser,
    @ZBody(ServiceBody) body: ServiceBody,
  ): Promise<Service> {
    return respond(Service, await this.services.create(user, body));
  }

  @Roles('provider')
  @Patch('services/:id')
  async updateService(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @ZBody(ServiceBody) body: ServiceBody,
  ): Promise<Service> {
    return respond(Service, await this.services.update(user, id, body));
  }

  @Roles('provider')
  @Delete('services/:id')
  @HttpCode(204)
  async deleteService(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    await this.services.remove(user, id);
  }

  @Roles('provider')
  @Put('areas')
  async updateAreas(@CurrentUser() user: AuthUser, @ZBody(AreasBody) body: AreasBody): Promise<OwnProvider> {
    return respond(OwnProvider, await this.listing.updateAreas(user, body));
  }

  @Roles('provider')
  @Patch('business')
  async updateBusiness(
    @CurrentUser() user: AuthUser,
    @ZBody(UpdateBusinessBody) body: UpdateBusinessBody,
  ): Promise<UpdateBusinessResult> {
    return respond(UpdateBusinessResult, await this.listing.updateBusiness(user, body));
  }

  /** A26. Multer (413) and UploadPipe (400/415) run before the handler (D-5). */
  @Roles('user')
  @Put('photo')
  @UseInterceptors(FileInterceptor('file', UPLOAD_MULTER_OPTIONS))
  async putPhoto(
    @CurrentUser() user: AuthUser,
    @UploadedFile(new UploadPipe('photo')) file: CheckedUpload,
  ): Promise<PhotoResult> {
    return respond(PhotoResult, await this.photos.put(user, file));
  }

  @Roles('user')
  @Delete('photo')
  @HttpCode(204)
  async deletePhoto(@CurrentUser() user: AuthUser): Promise<void> {
    await this.photos.remove(user);
  }

  @Roles('provider')
  @Get('dashboard')
  async getDashboard(@CurrentUser() user: AuthUser): Promise<ProviderDashboard> {
    return respond(ProviderDashboard, await this.dashboard.get(user));
  }
}

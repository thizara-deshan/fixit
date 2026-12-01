import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DocumentMeta, DocumentUploadFields, VerificationState, type DocumentType } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { ZBody } from '../../common/decorators/zod';
import { UPLOAD_MULTER_OPTIONS, UploadPipe, type CheckedUpload } from '../../common/pipes/upload.pipe';
import { Roles } from '../../common/decorators/roles';
import { respond } from '../../common/http/respond';
import { VerificationService } from './verification.service';

/** ARCH §3.3 verification routes (S26). */
@Controller('me/provider/verification')
export class VerificationController {
  constructor(private readonly verification: VerificationService) {}

  @Roles('provider')
  @Get()
  async get(@CurrentUser() user: AuthUser): Promise<VerificationState> {
    return respond(VerificationState, await this.verification.get(user));
  }

  /** S26.E1: multipart `type` + `file`. Multer (413) and UploadPipe (400/415) run first (D-5). */
  @Roles('provider')
  @Post('documents')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', UPLOAD_MULTER_OPTIONS))
  async upload(
    @CurrentUser() user: AuthUser,
    @ZBody(DocumentUploadFields) fields: { type: DocumentType },
    @UploadedFile(new UploadPipe('document')) file: CheckedUpload,
  ): Promise<DocumentMeta> {
    return respond(DocumentMeta, await this.verification.upload(user, fields.type, file));
  }

  @Roles('provider')
  @Delete('documents/:id')
  @HttpCode(204)
  async unstage(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    await this.verification.unstage(user, id);
  }

  @Roles('provider')
  @Post('submit')
  @HttpCode(200)
  async submit(@CurrentUser() user: AuthUser): Promise<VerificationState> {
    return respond(VerificationState, await this.verification.submit(user));
  }
}

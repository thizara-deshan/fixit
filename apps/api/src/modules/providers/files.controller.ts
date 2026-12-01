import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { Public } from '../../common/decorators/public';
import { PhotoService } from './photo.service';
import { VerificationService } from './verification.service';

/** ARCH §3.3 file routes: storage is private, everything is streamed through the API (D12). */
@Controller('files')
export class FilesController {
  constructor(
    private readonly photos: PhotoService,
    private readonly verification: VerificationService,
  ) {}

  /** Public; the key changes on every upload, so the response can be cached forever. */
  @Public()
  @Get('photos/:key')
  async photo(@Param('key') key: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.photos.open(key);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return new StreamableFile(file.body, { type: file.contentType, length: file.size });
  }

  /** BR-17: never public, never cached. */
  @Roles('provider', 'admin')
  @Get('documents/:id')
  async document(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.verification.openDocument(user, id);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.size,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    });
  }
}

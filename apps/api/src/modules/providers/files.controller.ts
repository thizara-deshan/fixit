import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public';
import { PhotoService } from './photo.service';

/** ARCH §3.3 file routes: storage is private, everything is streamed through the API (D12). */
@Controller('files')
export class FilesController {
  constructor(private readonly photos: PhotoService) {}

  /** Public; the key changes on every upload, so the response can be cached forever. */
  @Public()
  @Get('photos/:key')
  async photo(@Param('key') key: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.photos.open(key);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return new StreamableFile(file.body, { type: file.contentType, length: file.size });
  }
}

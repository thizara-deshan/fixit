import { resolve } from 'node:path';
import { Global, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { LocalStorageService } from './local.storage';
import { StorageService } from './storage.service';

@Global()
@Module({
  providers: [
    {
      provide: StorageService,
      inject: [ENV],
      useFactory: (env: Env): StorageService => {
        if (env.STORAGE_DRIVER === 's3') throw new Error('STORAGE_DRIVER=s3 is not implemented until M22.');
        return new LocalStorageService(resolve(env.STORAGE_LOCAL_DIR));
      },
    },
  ],
  exports: [StorageService],
})
export class StorageModule {}

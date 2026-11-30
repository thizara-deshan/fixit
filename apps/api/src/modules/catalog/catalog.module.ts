import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { ProfileService } from './profile.service';
import { SearchService } from './search.service';

@Module({
  controllers: [CatalogController],
  providers: [CatalogService, SearchService, ProfileService],
})
export class CatalogModule {}

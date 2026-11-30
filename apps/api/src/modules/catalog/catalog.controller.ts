import { Controller, Get, Param } from '@nestjs/common';
import {
  CatalogResponse,
  DiscoverQuery,
  DiscoverResult,
  ENDPOINTS,
  PageQuery,
  ProviderPublicProfile,
  PublicReviewPage,
  type ProviderCard,
} from '@fixit/contracts';
import { Public } from '../../common/decorators/public';
import { ZQuery } from '../../common/decorators/zod';
import { respond } from '../../common/http/respond';
import { CatalogService } from './catalog.service';
import { ProfileService } from './profile.service';
import { SearchService } from './search.service';

/** ARCH §3.2 public catalog routes. `providers/featured` is declared before `providers/:id` so Express matches it first. */
@Controller()
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly searchService: SearchService,
    private readonly profiles: ProfileService,
  ) {}

  @Public()
  @Get('catalog')
  async getCatalog(): Promise<CatalogResponse> {
    return respond(CatalogResponse, await this.catalog.getCatalog());
  }

  @Public()
  @Get('providers')
  async search(@ZQuery(DiscoverQuery) query: DiscoverQuery): Promise<DiscoverResult> {
    return respond(DiscoverResult, await this.searchService.search(query));
  }

  @Public()
  @Get('providers/featured')
  async featured(): Promise<ProviderCard[]> {
    return respond(ENDPOINTS.providers_featured.response, await this.searchService.featured());
  }

  /** `:id` is checked with the contracts Id schema in the service: malformed → 404 (decision 009 §5). */
  @Public()
  @Get('providers/:id')
  async profile(@Param('id') id: string): Promise<ProviderPublicProfile> {
    return respond(ProviderPublicProfile, await this.profiles.profile(id));
  }

  @Public()
  @Get('providers/:id/reviews')
  async reviews(@Param('id') id: string, @ZQuery(PageQuery) query: PageQuery): Promise<PublicReviewPage> {
    return respond(PublicReviewPage, await this.profiles.reviews(id, query.page));
  }
}

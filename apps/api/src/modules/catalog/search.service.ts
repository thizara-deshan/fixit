import { Injectable } from '@nestjs/common';
import {
  normalizeDiscoverQuery,
  PAGE_SIZE,
  type DiscoverQuery,
  type DiscoverResult,
  type ProviderCard,
} from '@fixit/contracts';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CatalogService } from './catalog.service';
import { featuredIds, loadCards, runDiscover } from './search.repo';

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
  ) {}

  /** GET /providers (F-06, F-07, F-08). */
  async search(q: DiscoverQuery): Promise<DiscoverResult> {
    const lookup = await this.catalog.lookup();
    const n = normalizeDiscoverQuery(q, lookup);
    const r = await runDiscover(this.prisma, n);
    return {
      items: r.cards,
      page: r.page,
      pageSize: PAGE_SIZE.discover,
      total: r.total,
      totalPages: r.totalPages,
      categoryCounts: Object.fromEntries(lookup.categories.map((c) => [c.id, r.counts.get(c.id) ?? 0])),
      matchedCategoryId: n.matchedCategoryId,
    };
  }

  /** GET /providers/featured (F-05, BR-08). */
  async featured(): Promise<ProviderCard[]> {
    return loadCards(this.prisma, await featuredIds(this.prisma));
  }
}

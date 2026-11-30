import { Injectable } from '@nestjs/common';
import type { CatalogResponse, NamedCategory } from '@fixit/contracts';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CATEGORY_SELECT, toCategory } from './mappers';

/** What normalizeDiscoverQuery needs: active categories and active towns only. */
export interface DiscoverLookup {
  categories: NamedCategory[];
  towns: { id: string }[];
}

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async getCatalog(): Promise<CatalogResponse> {
    const [categories, districts, towns] = await this.prisma.$transaction([
      this.prisma.category.findMany({
        where: { active: true },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: CATEGORY_SELECT,
      }),
      this.prisma.district.findMany({
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, order: true },
      }),
      this.prisma.town.findMany({
        where: { active: true },
        orderBy: [{ district: { order: 'asc' } }, { order: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, districtId: true },
      }),
    ]);
    return { categories: categories.map(toCategory), districts, towns };
  }

  async lookup(): Promise<DiscoverLookup> {
    const [categories, towns] = await this.prisma.$transaction([
      this.prisma.category.findMany({
        where: { active: true },
        select: { id: true, name: true, order: true },
      }),
      this.prisma.town.findMany({ where: { active: true }, select: { id: true } }),
    ]);
    return { categories, towns };
  }
}

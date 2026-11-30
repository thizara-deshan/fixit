import { Injectable } from '@nestjs/common';
import {
  Id,
  reviewsTotalPages,
  reviewsWindow,
  type ProviderPublicProfile,
  type PublicReviewPage,
} from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { LISTED_WHERE } from './listed.repo';
import { PROFILE_SELECT, REVIEW_SELECT, toPublicProfile, toPublicReview } from './mappers';

@Injectable()
export class ProfileService {
  constructor(private readonly prisma: PrismaService) {}

  /** GET /providers/:id (F-09). Unknown, malformed, draft or suspended-owner → 404 (BR-01, BR-41, decision 009 §5). */
  async profile(id: string): Promise<ProviderPublicProfile> {
    const row = Id.safeParse(id).success
      ? await this.prisma.providerProfile.findFirst({
          where: { id, ...LISTED_WHERE },
          select: PROFILE_SELECT,
        })
      : null;
    const profile = row === null ? null : toPublicProfile(row);
    if (profile === null) throw AppError.notFound('Provider');
    return profile;
  }

  /** GET /providers/:id/reviews: visible reviews, newest first, decision 003 window. */
  async reviews(id: string, page: number): Promise<PublicReviewPage> {
    await this.assertListed(id);
    const where = { providerId: id, visibility: 'visible' as const };
    const { offset, limit } = reviewsWindow(page);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
        select: REVIEW_SELECT,
      }),
    ]);
    return {
      items: rows.map(toPublicReview),
      page: Math.max(page, 1),
      pageSize: limit,
      total,
      totalPages: reviewsTotalPages(total),
    };
  }

  private async assertListed(id: string): Promise<void> {
    const found = Id.safeParse(id).success
      ? await this.prisma.providerProfile.count({ where: { id, ...LISTED_WHERE } })
      : 0;
    if (found === 0) throw AppError.notFound('Provider');
  }
}

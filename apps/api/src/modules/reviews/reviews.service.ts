import { Injectable } from '@nestjs/common';
import { reviewEligibility, type CreateReviewBody, type Review } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { lockProvider } from '../providers/provider.repo';
import { lockRequest } from '../requests/request.repo';
import { OWN_REVIEW_SELECT, toReview } from './mappers';
import { recomputeRating } from './rating.repo';

/** ARCH §3.5 POST /me/requests/:ref/review. "My" request comes from the token, never from the client (D3). */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /** A19 (D-3, D-4): lock request → eligibility → lock provider → insert → recompute, one transaction. */
  async create(user: AuthUser, ref: string, body: CreateReviewBody): Promise<Review> {
    const now = this.clock.now();
    const reviewId = await this.prisma.$transaction(async (tx) => {
      const requestId = await lockRequest(tx, ref, { customerId: user.id }); // other owner / unknown / malformed → null
      if (requestId === null) throw AppError.notFound('Request');
      const r = await tx.serviceRequest.findUniqueOrThrow({
        where: { id: requestId },
        select: {
          status: true,
          customerId: true,
          completedAt: true,
          providerId: true,
          review: { select: { id: true } },
        },
      });
      const check = reviewEligibility(
        { status: r.status, customerId: r.customerId, completedAt: r.completedAt?.toISOString() ?? null },
        r.review,
        user.id,
        now,
      );
      if (!check.ok) throw AppError.rule(check.rule); // BR-24 / BR-25
      await lockProvider(tx, r.providerId); // ARCH §7.7: aggregates are written under the provider lock
      const created = await tx.review.create({
        data: {
          requestId,
          providerId: r.providerId,
          authorId: user.id,
          rating: body.rating,
          text: body.text, // trimmed by CreateReviewBody (BR-26)
          createdAt: now,
        },
        select: { id: true },
      });
      await recomputeRating(tx, r.providerId); // F-29 / BR-27, same transaction
      return created.id;
    });
    return toReview(
      await this.prisma.review.findUniqueOrThrow({ where: { id: reviewId }, select: OWN_REVIEW_SELECT }),
    );
  }
}

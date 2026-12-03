import type { PrismaClient, ReviewVisibility } from '@prisma/client';
import { ratingFrom } from '@fixit/contracts';
import { TEST_NOW } from './app';
import { hoursBefore, seedRequest } from './requests';

/** A completed request customer → provider with a review on it (visible unless said otherwise). Aggregates are NOT updated: call syncRating. */
export async function seedReview(
  prisma: PrismaClient,
  o: {
    customer: { id: string; mobile: string };
    provider: { providerId: string; userId: string };
    rating: number;
    visibility?: ReviewVisibility;
  },
): Promise<{ id: string; requestId: string }> {
  const r = await seedRequest(prisma, {
    customer: o.customer,
    provider: o.provider,
    status: 'completed',
    createdAt: hoursBefore(72),
  });
  const v = await prisma.review.create({
    data: {
      requestId: r.id,
      providerId: o.provider.providerId,
      authorId: o.customer.id,
      rating: o.rating,
      text: 'Seeded review text, long enough.',
      visibility: o.visibility ?? 'visible',
      createdAt: hoursBefore(48),
    },
    select: { id: true },
  });
  return { id: v.id, requestId: r.id };
}

/** Sets ratingAvg/reviewCount from the visible reviews, as the API does (used to set up a consistent "before"). */
export async function syncRating(prisma: PrismaClient, providerId: string): Promise<void> {
  const rows = await prisma.review.findMany({
    where: { providerId, visibility: 'visible' },
    select: { rating: true },
  });
  const agg = ratingFrom(rows.map((r) => r.rating));
  await prisma.providerProfile.update({
    where: { id: providerId },
    data: { ratingAvg: agg.rating, reviewCount: agg.count },
  });
}

/** The stored aggregates of a listing. */
export async function aggregatesOf(
  prisma: PrismaClient,
  providerId: string,
): Promise<{ ratingAvg: number | null; reviewCount: number }> {
  return prisma.providerProfile.findUniqueOrThrow({
    where: { id: providerId },
    select: { ratingAvg: true, reviewCount: true },
  });
}

/** A completed request `daysAgo` days after completion, not reviewed. */
export function completedDaysAgo(days: number): { status: 'completed'; createdAt: Date } {
  // seedRequest completes 1.5 h after createdAt
  return { status: 'completed', createdAt: new Date(TEST_NOW.getTime() - days * 86_400_000 - 90 * 60_000) };
}

export const REVIEW_BODY = { rating: 4, text: 'Fixed the leak quickly and tidied up.' };

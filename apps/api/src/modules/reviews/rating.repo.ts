import { ratingFrom } from '@fixit/contracts';
import type { Tx } from '../requests/request.repo';

/**
 * BR-27 / ARCH §7.7: rating = average of VISIBLE reviews rounded to 1 dp (null = "New"), count = visible reviews.
 * Recomputed, never incremented. Call inside the writing transaction, after lockProvider (D-4). M20 hide/restore reuse it.
 */
export async function recomputeRating(
  tx: Tx,
  providerId: string,
): Promise<{ rating: number | null; count: number }> {
  const rows = await tx.review.findMany({
    where: { providerId, visibility: 'visible' },
    select: { rating: true },
  });
  const agg = ratingFrom(rows.map((r) => r.rating));
  await tx.providerProfile.update({
    where: { id: providerId },
    data: { ratingAvg: agg.rating, reviewCount: agg.count },
  });
  return agg;
}

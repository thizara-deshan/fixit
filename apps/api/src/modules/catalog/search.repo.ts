import { Prisma } from '@prisma/client';
import type { NormalizedDiscover, SortKey } from '@fixit/contracts';
import { LISTED_SQL } from './listed.repo';

/** BR-03: free text matches literally. `\`, `%` and `_` are escaped for ILIKE … ESCAPE '\'. */
export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Top rated (BR-06) = compareProviders('rating'): rating desc with no-review providers last, review count desc,
 * name (ICU root = localeCompare 'en'), id (code-unit order = JS `<`). Decision 009 §4.
 */
export const TOP_RATED = Prisma.sql`CASE WHEN p."reviewCount" > 0 THEN p."ratingAvg" END DESC NULLS LAST, p."reviewCount" DESC, p."businessName" COLLATE "und-x-icu" ASC, p.id COLLATE "C" ASC`;

/** ARCH §7.6 "base": listed + every active filter except category, so counts reflect all other filters (BR-05). */
export function baseWhere(n: NormalizedDiscover): Prisma.Sql {
  const parts: Prisma.Sql[] = [LISTED_SQL];
  if (n.text !== null) parts.push(Prisma.sql`p."searchText" ILIKE ${`%${escapeLike(n.text)}%`} ESCAPE '\\'`);
  if (n.loc !== null)
    parts.push(
      Prisma.sql`EXISTS (SELECT 1 FROM "ServiceArea" a WHERE a."providerId" = p.id AND a."townId" = ${n.loc})`,
    );
  if (n.minRating !== null) parts.push(Prisma.sql`p."reviewCount" > 0 AND p."ratingAvg" >= ${n.minRating}`);
  if (n.verifiedOnly) parts.push(Prisma.sql`p."verificationStatus" = 'verified'`);
  if (n.maxPrice !== null) parts.push(Prisma.sql`p."startingPrice" <= ${n.maxPrice}`);
  return Prisma.join(
    parts.map((x) => Prisma.sql`(${x})`),
    ' AND ',
  );
}

/** Several categories combine as OR (BR-05). */
export const categoryWhere = (cats: readonly string[] | null): Prisma.Sql =>
  cats === null ? Prisma.sql`TRUE` : Prisma.sql`p."categoryId" IN (${Prisma.join([...cats])})`;

/** BR-06, equal to compareProviders(sort, loc). "Town first" without a town is Top rated. */
export function discoverOrder(sort: SortKey, loc: string | null): Prisma.Sql {
  if (sort === 'reviews') return Prisma.sql`p."reviewCount" DESC, ${TOP_RATED}`;
  if (sort === 'town' && loc !== null)
    return Prisma.sql`CASE WHEN p."baseTownId" = ${loc} THEN 0 ELSE 1 END, ${TOP_RATED}`;
  return TOP_RATED;
}

import { Prisma, type PrismaClient } from '@prisma/client';
import {
  FEATURED_LIMIT,
  PAGE_SIZE,
  type NormalizedDiscover,
  type ProviderCard,
  type SortKey,
} from '@fixit/contracts';
import { LISTED_FROM, LISTED_SQL } from './listed.repo';
import { CARD_SELECT, toProviderCard } from './mappers';

type Db = Prisma.TransactionClient;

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

/** Cards for these ids, in the given order (the SQL order). */
export async function loadCards(db: Db, ids: readonly string[]): Promise<ProviderCard[]> {
  if (ids.length === 0) return [];
  const rows = await db.providerProfile.findMany({ where: { id: { in: [...ids] } }, select: CARD_SELECT });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    const card = row === undefined ? null : toProviderCard(row);
    return card === null ? [] : [card];
  });
}

export interface DiscoverPage {
  cards: ProviderCard[];
  total: number;
  totalPages: number;
  page: number; // clamped: beyond the last page → the last page (ARCH §2.6)
  counts: ReadonlyMap<string, number>; // categoryId → count over the base filter (BR-05); absent = 0
}

/** ARCH §7.6 in one REPEATABLE READ snapshot (decision 009 §2). */
export function runDiscover(prisma: PrismaClient, n: NormalizedDiscover): Promise<DiscoverPage> {
  const where = baseWhere(n);
  const filtered = Prisma.sql`${where} AND ${categoryWhere(n.cats)}`;
  const size = PAGE_SIZE.discover;
  return prisma.$transaction(
    async (tx) => {
      const counts = await tx.$queryRaw<{ categoryId: string; n: number }[]>(
        Prisma.sql`SELECT p."categoryId" AS "categoryId", count(*)::int AS n FROM ${LISTED_FROM} WHERE ${where} GROUP BY p."categoryId"`,
      );
      const [row] = await tx.$queryRaw<{ n: number }[]>(
        Prisma.sql`SELECT count(*)::int AS n FROM ${LISTED_FROM} WHERE ${filtered}`,
      );
      const total = row?.n ?? 0;
      const totalPages = Math.ceil(total / size);
      const page = Math.min(n.page, Math.max(totalPages, 1));
      const ids = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT p.id FROM ${LISTED_FROM} WHERE ${filtered} ORDER BY ${discoverOrder(n.sort, n.loc)} LIMIT ${size} OFFSET ${(page - 1) * size}`,
      );
      const cards = await loadCards(
        tx,
        ids.map((r) => r.id),
      );
      return { cards, total, totalPages, page, counts: new Map(counts.map((c) => [c.categoryId, c.n])) };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

/** BR-08: up to 4 verified listed providers with ≥ 1 review, Top rated (= selectFeatured). */
export async function featuredIds(db: Db): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT p.id FROM ${LISTED_FROM} WHERE ${LISTED_SQL} AND p."verificationStatus" = 'verified' AND p."reviewCount" >= 1 ORDER BY ${TOP_RATED} LIMIT ${FEATURED_LIMIT}`,
  );
  return rows.map((r) => r.id);
}
